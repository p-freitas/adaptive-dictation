//! Learning from the corrections made in the Live Composer (phase 3, see
//! docs/ROADMAP.md). Correcting a word and inserting the text is the whole
//! interaction; changing a learned word back un-learns it.
//!
//! What is learned reaches recognition through [`applied`]: hints as model
//! vocabulary, active items as fuzzy-correction words and phrase replacements.

pub mod classify;
pub mod store;

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, RwLock};

use log::{debug, warn};
use once_cell::sync::Lazy;
use regex::Regex;
use tauri::{AppHandle, Manager};

use crate::composer::CorrectionRecord;
use crate::settings::get_settings;
use classify::{clean, is_recognition_fix, MAX_WORDS};
use store::{LearnedItem, LearningStore, Level};

/// Largest file `learning_import` reads.
const MAX_IMPORT_BYTES: u64 = 5 * 1024 * 1024;

/// What learning currently changes in recognition. Empty when learning is off.
#[derive(Default)]
pub struct Applied {
    /// Items at hint level or above, for the composer's marks.
    pub items: Vec<LearnedItem>,
    /// Corrected forms of those items: vocabulary for models that take it.
    pub hints: Vec<String>,
    /// Corrected forms of active items: fuzzy correction for the others.
    pub active: Vec<String>,
    /// Active multi-word phrases, as recognized → as corrected.
    replacements: Vec<(Regex, String)>,
}

/// `phrase` as whole words, any case, any spacing between the words.
fn phrase_regex(phrase: &str) -> Option<Regex> {
    let words: Vec<String> = phrase.split_whitespace().map(regex::escape).collect();
    if words.is_empty() {
        return None;
    }
    Regex::new(&format!(r"(?i)\b{}\b", words.join(r"\s+"))).ok()
}

impl Applied {
    pub fn from_items(items: Vec<LearnedItem>) -> Self {
        let items: Vec<LearnedItem> = items
            .into_iter()
            .filter(|i| i.level >= Level::Hint)
            .collect();
        let forms = |min: Level| {
            let mut seen = HashSet::new();
            items
                .iter()
                .filter(|i| i.level >= min && seen.insert(i.corrected.clone()))
                .map(|i| i.corrected.clone())
                .collect::<Vec<_>>()
        };
        let (hints, active) = (forms(Level::Hint), forms(Level::Active));
        // A single word ("cloud") is too common to rewrite everywhere; the
        // fuzzy correction and the model's vocabulary handle it instead.
        let replacements = items
            .iter()
            .filter(|i| i.level == Level::Active && i.original.split_whitespace().count() > 1)
            .filter_map(|i| Some((phrase_regex(&i.original)?, i.corrected.clone())))
            .collect();
        Self {
            items,
            hints,
            active,
            replacements,
        }
    }

    /// Rewrites the recognized phrases of active items into their corrected form.
    pub fn replace(&self, text: &str) -> String {
        let mut text = text.to_string();
        for (pattern, corrected) in &self.replacements {
            if pattern.is_match(&text) {
                text = pattern
                    .replace_all(&text, regex::NoExpand(corrected))
                    .into_owned();
            }
        }
        text
    }
}

/// The user's own words, then the learned ones they don't already have.
pub fn with_words(user: &[String], learned: &[String]) -> Vec<String> {
    let mut seen: HashSet<String> = user.iter().map(|w| w.to_lowercase()).collect();
    let mut words = user.to_vec();
    words.extend(
        learned
            .iter()
            .filter(|w| seen.insert(w.to_lowercase()))
            .cloned(),
    );
    words
}

static APPLIED: Lazy<RwLock<Arc<Applied>>> = Lazy::new(Default::default);

/// What learning applies right now (cheap: a shared snapshot).
pub fn applied() -> Arc<Applied> {
    APPLIED.read().unwrap_or_else(|e| e.into_inner()).clone()
}

/// Refreshes [`applied`] from the store and the on/off setting. Call after
/// every change to either.
pub fn publish(app: &AppHandle) {
    let enabled = get_settings(app).learn_from_corrections;
    let learned = match (enabled, app.try_state::<Arc<LearningStore>>()) {
        (true, Some(store)) => match store.items() {
            Ok(items) => Applied::from_items(items),
            Err(e) => {
                warn!("Learning: can't read learning.db: {e}");
                Applied::default()
            }
        },
        _ => Applied::default(),
    };
    *APPLIED.write().unwrap_or_else(|e| e.into_inner()) = Arc::new(learned);
}

/// The applied item that `record` changes back, if any: the edit lies inside
/// an occurrence of its corrected form and turns it into the original
/// ("Claude Code" → "cloud Code" counts, as does "Claude Code" → "cloud code").
fn changed_back<'a>(r: &CorrectionRecord, items: &'a [LearnedItem]) -> Option<&'a LearnedItem> {
    let recognized = format!("{}{}{}", r.before, r.original, r.after);
    let edited = format!("{}{}{}", r.before, r.corrected, r.after);
    let (start, end) = (r.before.len(), r.before.len() + r.original.len());
    items.iter().find(|item| {
        recognized
            .match_indices(item.corrected.as_str())
            .any(|(s, m)| {
                let e = s + m.len();
                // The edited occurrence ends where the original one did, shifted
                // by the edit's change in length.
                s <= start
                    && e >= end
                    && edited
                        .get(s..e + r.corrected.len() - r.original.len())
                        .is_some_and(|now| clean(now).to_lowercase() == item.original)
            })
    })
}

/// The fix `r` teaches, if it is one: (as recognized, as corrected).
///
/// The composer reports only the words that changed, so "Cloud" → "Claude" in
/// "o Cloud Code" is widened over the capitalized words that follow it and
/// learned as "Cloud Code" → "Claude Code", the name the user meant.
/// shortcut: widens forward only; a name whose first word was fixed alone
/// ("Visual Studio Cold") is learned by that word.
pub fn fix_of(r: &CorrectionRecord) -> Option<(String, String)> {
    let (mut original, mut corrected) = (clean(&r.original), clean(&r.corrected));
    let capital = |w: &str| w.chars().next().is_some_and(char::is_uppercase);
    if capital(&corrected) && r.after.starts_with(char::is_whitespace) {
        for word in r.after.split_whitespace() {
            let name = clean(word);
            if !capital(&name) || corrected.split_whitespace().count() >= MAX_WORDS {
                break;
            }
            original = format!("{original} {name}");
            corrected = format!("{corrected} {name}");
            if name.len() != word.len() {
                break; // punctuation ends the name
            }
        }
    }
    is_recognition_fix(&original, &corrected).then_some((original, corrected))
}

/// Learns from one inserted text (one session): its corrections and the
/// text as inserted.
pub fn ingest(
    store: &LearningStore,
    records: &[CorrectionRecord],
    inserted: &str,
    model: &str,
    language: &str,
    now: i64,
) {
    let items: Vec<LearnedItem> = match store.items() {
        Ok(items) => items
            .into_iter()
            .filter(|i| i.level >= Level::Hint)
            .collect(),
        Err(e) => {
            warn!("Learning: can't read learning.db: {e}");
            return;
        }
    };
    // Each pair counts once per session, as a fix or as negative evidence.
    let mut negatives: HashSet<(String, String)> = HashSet::new();
    let mut fixes: HashMap<(String, String), i64> = HashMap::new();
    for r in records {
        if let Some(item) = changed_back(r, &items) {
            negatives.insert((item.original.clone(), item.corrected.clone()));
            continue;
        }
        if let Some((original, corrected)) = fix_of(r) {
            *fixes
                .entry((original.to_lowercase(), corrected))
                .or_default() += 1;
        }
    }
    // A learned phrase left as recognized: the user wanted it that way. Single
    // words are too common to say anything ("cloud" is usually right).
    for item in &items {
        if item.original.split_whitespace().count() > 1
            && phrase_regex(&item.original).is_some_and(|p| p.is_match(inserted))
        {
            negatives.insert((item.original.clone(), item.corrected.clone()));
        }
    }

    for (original, corrected) in negatives {
        match store.record_negative(&original, &corrected) {
            Ok(level) => debug!("Learning: \"{corrected}\" changed back, now {level:?}"),
            Err(e) => warn!("Learning: can't record a change back: {e}"),
        }
    }
    for ((original, corrected), times) in fixes {
        match store.record_fix(&original, &corrected, times, model, language, now) {
            Ok(level) => debug!("Learning: \"{original}\" → \"{corrected}\", {level:?}"),
            Err(e) => warn!("Learning: can't record a fix: {e}"),
        }
    }
}

/// Learns from an inserted Live Composer text, unless learning is off.
pub fn remember(app: &AppHandle, records: &[CorrectionRecord], inserted: &str) {
    let settings = get_settings(app);
    if !settings.learn_from_corrections {
        return;
    }
    let Some(store) = app.try_state::<Arc<LearningStore>>() else {
        return;
    };
    ingest(
        &store,
        records,
        inserted,
        &settings.selected_model,
        &settings.selected_language,
        chrono::Utc::now().timestamp(),
    );
    publish(app);
}

/* ---------- commands ----------------------------------------------------- */

fn store(app: &AppHandle) -> Result<Arc<LearningStore>, String> {
    app.try_state::<Arc<LearningStore>>()
        .map(|s| Arc::clone(&s))
        .ok_or_else(|| "learning.db is not available".to_string())
}

/// What the composer may announce as "Learns on insert" for this edit: the
/// corrected term of a recognition fix that doesn't change a learned word back.
#[tauri::command]
#[specta::specta]
pub fn learning_check(app: AppHandle, record: CorrectionRecord) -> Option<String> {
    if !get_settings(&app).learn_from_corrections
        || changed_back(&record, &applied().items).is_some()
    {
        return None;
    }
    fix_of(&record).map(|(_, corrected)| corrected)
}

/// Everything learned, applied or not, most recent first.
#[tauri::command]
#[specta::specta]
pub fn learning_items(app: AppHandle) -> Result<Vec<LearnedItem>, String> {
    store(&app)?.items().map_err(|e| e.to_string())
}

#[tauri::command]
#[specta::specta]
pub fn learning_delete(app: AppHandle, id: i64) -> Result<(), String> {
    store(&app)?.delete(id).map_err(|e| e.to_string())?;
    publish(&app);
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn learning_delete_all(app: AppHandle) -> Result<(), String> {
    store(&app)?.delete_all().map_err(|e| e.to_string())?;
    publish(&app);
    Ok(())
}

/// Writes everything learned to `path` as JSON.
#[tauri::command]
#[specta::specta]
pub fn learning_export(app: AppHandle, path: String) -> Result<(), String> {
    let items = store(&app)?.items().map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(&items).map_err(|e| e.to_string())?;
    std::fs::write(path, json).map_err(|e| e.to_string())
}

/// Adds the items of a file written by `learning_export`. Returns how many.
#[tauri::command]
#[specta::specta]
pub fn learning_import(app: AppHandle, path: String) -> Result<u32, String> {
    let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if size > MAX_IMPORT_BYTES {
        return Err("file_too_large".into());
    }
    let json = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let items: Vec<LearnedItem> = serde_json::from_str(&json).map_err(|_| "invalid_file")?;
    let imported = store(&app)?.import(&items).map_err(|e| e.to_string())?;
    publish(&app);
    Ok(imported as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rec(before: &str, original: &str, corrected: &str, after: &str) -> CorrectionRecord {
        CorrectionRecord {
            kind: "replace".into(),
            original: original.into(),
            corrected: corrected.into(),
            before: before.into(),
            after: after.into(),
            likely_recognition_fix: true,
        }
    }

    fn fix(original: &str, corrected: &str) -> CorrectionRecord {
        rec("", original, corrected, "")
    }

    fn level(s: &LearningStore) -> Level {
        s.items().unwrap()[0].level
    }

    #[test]
    fn learns_fixes_ignores_rewrites() {
        let s = store::in_memory();
        let records = [
            fix("Cloud Code", "Claude Code"),
            fix("cloud code,", "Claude Code"),
            fix("eu acho que", "na minha opinião"),
        ];
        ingest(&s, &records, "quero usar o Claude Code", "m", "pt", 1);
        let items = s.items().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!((items[0].times, items[0].sessions), (2, 1));
        assert_eq!(items[0].level, Level::Hint);
    }

    #[test]
    fn a_fixed_word_widens_over_the_name_it_belongs_to() {
        let widened =
            |before, original, corrected, after| fix_of(&rec(before, original, corrected, after));
        let pair = |o: &str, c: &str| Some((o.to_string(), c.to_string()));
        assert_eq!(
            widened("usar o ", "Cloud", "Claude", " Code hoje"),
            pair("Cloud Code", "Claude Code")
        );
        assert_eq!(
            widened("usar o ", "Cloud", "Claude", " Code. Depois"),
            pair("Cloud Code", "Claude Code")
        );
        // Not over a lowercase word, nor past punctuation right after the edit.
        assert_eq!(
            widened("pergunte ao ", "cloud", "Claude", " agora"),
            pair("cloud", "Claude")
        );
        assert_eq!(
            widened("", "Cloud", "Claude", ", Code"),
            pair("Cloud", "Claude")
        );
        assert_eq!(widened("", "eu acho", "na minha opinião", " Que"), None);
    }

    #[test]
    fn changing_back_a_whole_or_partial_phrase_unlearns() {
        let s = store::in_memory();
        ingest(&s, &[fix("cloud code", "Claude Code")], "", "m", "pt", 1);
        ingest(&s, &[fix("cloud code", "Claude Code")], "", "m", "pt", 2);
        assert_eq!(level(&s), Level::Active);

        // Only the first word edited back, inside "usar o Claude Code agora".
        let partial = rec("usar o ", "Claude", "cloud", " Code agora");
        ingest(&s, &[partial], "usar o cloud Code agora", "m", "pt", 3);
        assert_eq!(level(&s), Level::Hint);

        ingest(&s, &[fix("Claude Code", "cloud code")], "", "m", "pt", 4);
        assert_eq!(level(&s), Level::Removed);
        // The change back is never learned as a fix of its own.
        assert_eq!(s.items().unwrap().len(), 1);
    }

    #[test]
    fn keeping_a_learned_phrase_as_recognized_is_negative() {
        let s = store::in_memory();
        ingest(&s, &[fix("guit hub", "GitHub")], "", "m", "pt", 1);
        ingest(&s, &[], "abre o guit hub", "m", "pt", 2);
        assert_eq!(level(&s), Level::Removed);
    }

    fn item(original: &str, corrected: &str, level: Level) -> LearnedItem {
        LearnedItem {
            id: 0,
            original: original.into(),
            corrected: corrected.into(),
            times: 1,
            sessions: 1,
            streak: 1,
            negatives: 0,
            level,
            model: "m".into(),
            language: "pt".into(),
            first_seen: 0,
            last_seen: 0,
        }
    }

    #[test]
    fn applied_levels() {
        let a = Applied::from_items(vec![
            item("cloud code", "Claude Code", Level::Active),
            item("cloud", "Claude", Level::Active),
            item("open bote", "OpenBot", Level::Hint),
            item("fire crawl", "Firecrawl", Level::Removed),
        ]);
        assert_eq!(a.hints, ["Claude Code", "Claude", "OpenBot"]);
        assert_eq!(a.active, ["Claude Code", "Claude"]);
        assert_eq!(a.items.len(), 3);
        // Active phrases are replaced; single words and hints are not.
        assert_eq!(
            a.replace("Uso o Cloud  Code na cloud, e o open bote."),
            "Uso o Claude Code na cloud, e o open bote."
        );
        assert_eq!(a.replace("cloudcode"), "cloudcode");
    }

    #[test]
    fn learned_words_follow_the_users_own() {
        let user = vec!["Handy".to_string(), "claude".to_string()];
        let learned = vec!["Claude".to_string(), "GitHub".to_string()];
        assert_eq!(with_words(&user, &learned), ["Handy", "claude", "GitHub"]);
    }
}
