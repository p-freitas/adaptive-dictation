//! `learning.db`: what was learned from corrections, with the evidence behind
//! each item. Stores the fixed phrases only, never sentences or audio.

use std::path::Path;
use std::sync::Mutex;

use anyhow::Result;
use rusqlite::{params, Connection, OptionalExtension};
use rusqlite_migration::{Migrations, M};
use serde::{Deserialize, Serialize};
use specta::Type;

use super::classify::{clean, is_recognition_fix, MAX_WORDS};

/// Longest phrase accepted from an imported file, in characters.
const MAX_PHRASE: usize = 100;

static MIGRATIONS: &[M] = &[M::up(
    "CREATE TABLE learned (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        original TEXT NOT NULL,          -- as recognized, lowercased
        corrected TEXT NOT NULL,         -- as the user wrote it
        times INTEGER NOT NULL,          -- fixes seen
        sessions INTEGER NOT NULL,       -- inserted texts that had the fix
        streak INTEGER NOT NULL,         -- sessions since the last negative evidence
        negatives INTEGER NOT NULL,      -- times the user changed it back
        level INTEGER NOT NULL,
        model TEXT NOT NULL,
        language TEXT NOT NULL,
        first_seen INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        UNIQUE (original, corrected)
    );",
)];

/// How far a learned item may change recognition.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum Level {
    /// Kept as evidence only; not applied.
    Removed = 0,
    /// Given to the model as vocabulary.
    Hint = 1,
    /// May also change the recognized text.
    Active = 2,
}

impl Level {
    fn from_i64(v: i64) -> Self {
        match v {
            2 => Level::Active,
            1 => Level::Hint,
            _ => Level::Removed,
        }
    }

    fn down(self) -> Self {
        match self {
            Level::Active => Level::Hint,
            _ => Level::Removed,
        }
    }
}

/// The level `streak` sessions of fixes earn. One fix gives a hint, two
/// sessions make it active; once the user has changed it back, each step
/// needs one more session.
pub fn earned(streak: i64, negatives: i64) -> Level {
    let extra = i64::from(negatives > 0);
    if streak >= 2 + extra {
        Level::Active
    } else if streak > extra {
        Level::Hint
    } else {
        Level::Removed
    }
}

/// One learned item, as listed in Settings and exported to JSON.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct LearnedItem {
    /// Ignored on import.
    pub id: i64,
    pub original: String,
    pub corrected: String,
    pub times: i64,
    pub sessions: i64,
    pub streak: i64,
    pub negatives: i64,
    pub level: Level,
    pub model: String,
    pub language: String,
    pub first_seen: i64,
    pub last_seen: i64,
}

pub struct LearningStore {
    conn: Mutex<Connection>,
}

impl LearningStore {
    pub fn open(path: &Path) -> Result<Self> {
        Self::with_connection(Connection::open(path)?)
    }

    fn with_connection(mut conn: Connection) -> Result<Self> {
        Migrations::new(MIGRATIONS.to_vec()).to_latest(&mut conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    fn conn(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// One inserted text fixed `original` into `corrected` `times` times.
    /// Call once per pair and session.
    pub fn record_fix(
        &self,
        original: &str,
        corrected: &str,
        times: i64,
        model: &str,
        language: &str,
        now: i64,
    ) -> Result<Level> {
        let original = original.to_lowercase();
        let conn = self.conn();
        let row: Option<(i64, i64, i64, i64)> = conn
            .query_row(
                "SELECT id, streak, negatives, level FROM learned
                 WHERE original = ?1 AND corrected = ?2",
                params![original, corrected],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        match row {
            Some((id, streak, negatives, level)) => {
                let level = Level::from_i64(level).max(earned(streak + 1, negatives));
                conn.execute(
                    "UPDATE learned SET times = times + ?2, sessions = sessions + 1,
                     streak = streak + 1, level = ?3, model = ?4, language = ?5,
                     last_seen = ?6 WHERE id = ?1",
                    params![id, times, level as i64, model, language, now],
                )?;
                Ok(level)
            }
            None => {
                let level = earned(1, 0);
                conn.execute(
                    "INSERT INTO learned (original, corrected, times, sessions, streak,
                     negatives, level, model, language, first_seen, last_seen)
                     VALUES (?1, ?2, ?3, 1, 1, 0, ?4, ?5, ?6, ?7, ?7)",
                    params![
                        original,
                        corrected,
                        times,
                        level as i64,
                        model,
                        language,
                        now
                    ],
                )?;
                Ok(level)
            }
        }
    }

    /// The user changed `corrected` back to `original`: the item loses a level
    /// and its streak starts over. Returns the new level, or None if nothing
    /// was learned for the pair.
    pub fn record_negative(&self, original: &str, corrected: &str) -> Result<Option<Level>> {
        let original = original.to_lowercase();
        let conn = self.conn();
        let row: Option<(i64, i64)> = conn
            .query_row(
                "SELECT id, level FROM learned WHERE original = ?1 AND corrected = ?2",
                params![original, corrected],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((id, level)) = row else {
            return Ok(None);
        };
        let level = Level::from_i64(level).down();
        conn.execute(
            "UPDATE learned SET streak = 0, negatives = negatives + 1, level = ?2 WHERE id = ?1",
            params![id, level as i64],
        )?;
        Ok(Some(level))
    }

    /// Every learned item, applied or not, most recent first.
    pub fn items(&self) -> Result<Vec<LearnedItem>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT id, original, corrected, times, sessions, streak, negatives, level,
             model, language, first_seen, last_seen
             FROM learned ORDER BY last_seen DESC, id DESC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(LearnedItem {
                id: r.get(0)?,
                original: r.get(1)?,
                corrected: r.get(2)?,
                times: r.get(3)?,
                sessions: r.get(4)?,
                streak: r.get(5)?,
                negatives: r.get(6)?,
                level: Level::from_i64(r.get(7)?),
                model: r.get(8)?,
                language: r.get(9)?,
                first_seen: r.get(10)?,
                last_seen: r.get(11)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn delete(&self, id: i64) -> Result<()> {
        self.conn()
            .execute("DELETE FROM learned WHERE id = ?1", params![id])?;
        Ok(())
    }

    /// The user rewrote an item in Settings: what was heard, what is meant.
    /// Its evidence and level stay. Errors are codes for the UI: "invalid"
    /// (empty, too long, or the same text) and "duplicate" (already learned).
    pub fn update(&self, id: i64, original: &str, corrected: &str) -> Result<()> {
        let (original, corrected) = checked_pair(original, corrected)?;
        let conn = self.conn();
        let taken: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM learned WHERE original = ?1 AND corrected = ?2 AND id != ?3)",
            params![original, corrected, id],
            |r| r.get(0),
        )?;
        if taken {
            anyhow::bail!("duplicate");
        }
        conn.execute(
            "UPDATE learned SET original = ?2, corrected = ?3 WHERE id = ?1",
            params![id, original, corrected],
        )?;
        Ok(())
    }

    /// The user added a pair in Settings ("guit hub" → "GitHub"): active at
    /// once, since they said so. It has no sessions, which is how the list
    /// tells it was added by hand. Adding a pair already known reactivates it.
    pub fn add(&self, original: &str, corrected: &str, now: i64) -> Result<()> {
        let (original, corrected) = checked_pair(original, corrected)?;
        self.conn().execute(
            "INSERT INTO learned (original, corrected, times, sessions, streak, negatives,
             level, model, language, first_seen, last_seen)
             VALUES (?1, ?2, 0, 0, 2, 0, ?3, '', '', ?4, ?4)
             ON CONFLICT (original, corrected) DO UPDATE SET level = ?3,
             streak = MAX(streak, 2), last_seen = ?4",
            params![original, corrected, Level::Active as i64, now],
        )?;
        Ok(())
    }

    pub fn delete_all(&self) -> Result<()> {
        self.conn().execute("DELETE FROM learned", [])?;
        Ok(())
    }

    /// Adds exported items, replacing the ones already learned for the same
    /// pair. Items that don't look like a fix are skipped. Returns how many
    /// were imported.
    pub fn import(&self, items: &[LearnedItem]) -> Result<usize> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        let mut imported = 0;
        for item in items {
            let (original, corrected) =
                (clean(&item.original).to_lowercase(), clean(&item.corrected));
            if original.chars().count() > MAX_PHRASE
                || corrected.chars().count() > MAX_PHRASE
                || !is_recognition_fix(&original, &corrected)
            {
                continue;
            }
            let count = |v: i64| v.max(0);
            tx.execute(
                "INSERT INTO learned (original, corrected, times, sessions, streak, negatives,
                 level, model, language, first_seen, last_seen)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
                 ON CONFLICT (original, corrected) DO UPDATE SET times = ?3, sessions = ?4,
                 streak = ?5, negatives = ?6, level = ?7, model = ?8, language = ?9,
                 first_seen = ?10, last_seen = ?11",
                params![
                    original,
                    corrected,
                    count(item.times),
                    count(item.sessions),
                    count(item.streak),
                    count(item.negatives),
                    item.level as i64,
                    item.model,
                    item.language,
                    item.first_seen,
                    item.last_seen
                ],
            )?;
            imported += 1;
        }
        tx.commit()?;
        Ok(imported)
    }
}

/// A pair typed in Settings, cleaned: up to 3 words and 100 characters on each
/// side, and not the same text. Error "invalid" otherwise.
fn checked_pair(original: &str, corrected: &str) -> Result<(String, String)> {
    let (original, corrected) = (clean(original).to_lowercase(), clean(corrected));
    let fits = |s: &str| {
        !s.is_empty()
            && s.chars().count() <= MAX_PHRASE
            && s.split_whitespace().count() <= MAX_WORDS
    };
    if !fits(&original) || !fits(&corrected) || original == corrected {
        anyhow::bail!("invalid");
    }
    Ok((original, corrected))
}

#[cfg(test)]
pub(crate) fn in_memory() -> LearningStore {
    LearningStore::with_connection(Connection::open_in_memory().unwrap()).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fix(s: &LearningStore) -> Level {
        s.record_fix("Cloud Code", "Claude Code", 1, "m", "pt", 1)
            .unwrap()
    }

    fn back(s: &LearningStore) -> Option<Level> {
        s.record_negative("cloud code", "Claude Code").unwrap()
    }

    #[test]
    fn one_fix_hints_two_sessions_activate() {
        let s = in_memory();
        assert_eq!(fix(&s), Level::Hint);
        assert_eq!(fix(&s), Level::Active);
        let items = s.items().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].original, "cloud code");
        assert_eq!(items[0].sessions, 2);
    }

    #[test]
    fn changing_back_demotes_and_needs_two_new_sessions() {
        let s = in_memory();
        fix(&s);
        fix(&s);
        assert_eq!(back(&s), Some(Level::Hint));
        assert_eq!(fix(&s), Level::Hint);
        assert_eq!(fix(&s), Level::Hint);
        assert_eq!(fix(&s), Level::Active);

        assert_eq!(back(&s), Some(Level::Hint));
        assert_eq!(back(&s), Some(Level::Removed));
        assert_eq!(fix(&s), Level::Removed);
        assert_eq!(fix(&s), Level::Hint);
    }

    #[test]
    fn negative_without_item_does_nothing() {
        let s = in_memory();
        assert_eq!(back(&s), None);
        assert!(s.items().unwrap().is_empty());
    }

    #[test]
    fn delete_and_delete_all() {
        let s = in_memory();
        fix(&s);
        s.record_fix("guit hub", "GitHub", 1, "m", "pt", 2).unwrap();
        let id = s.items().unwrap()[0].id;
        s.delete(id).unwrap();
        assert_eq!(s.items().unwrap().len(), 1);
        s.delete_all().unwrap();
        assert!(s.items().unwrap().is_empty());
    }

    #[test]
    fn update_rewrites_an_item_and_keeps_its_evidence() {
        let s = in_memory();
        fix(&s);
        fix(&s);
        s.record_fix("guit hub", "GitHub", 1, "m", "pt", 2).unwrap();
        let id = s
            .items()
            .unwrap()
            .iter()
            .find(|i| i.corrected == "Claude Code")
            .unwrap()
            .id;

        s.update(id, " Cloud  Code ", "Claude Code CLI").unwrap();
        let item = s.items().unwrap().into_iter().find(|i| i.id == id).unwrap();
        assert_eq!(
            (item.original.as_str(), item.corrected.as_str()),
            ("cloud code", "Claude Code CLI")
        );
        assert_eq!((item.level, item.sessions), (Level::Active, 2));

        let code = |r: Result<()>| r.unwrap_err().to_string();
        assert_eq!(code(s.update(id, "guit hub", "GitHub")), "duplicate");
        assert_eq!(code(s.update(id, "", "Claude")), "invalid");
        assert_eq!(code(s.update(id, "claude", "claude")), "invalid");
        assert_eq!(code(s.update(id, "um dois tres quatro", "x")), "invalid");
    }

    #[test]
    fn a_pair_added_by_hand_is_active_at_once() {
        let s = in_memory();
        s.add("Guit Hub", "GitHub", 5).unwrap();
        let item = &s.items().unwrap()[0];
        assert_eq!(
            (item.original.as_str(), item.level, item.sessions),
            ("guit hub", Level::Active, 0)
        );

        // Changed back once, it is a hint; adding it again makes it active.
        s.record_negative("guit hub", "GitHub").unwrap();
        assert_eq!(s.items().unwrap()[0].level, Level::Hint);
        s.add("guit hub", "GitHub", 6).unwrap();
        assert_eq!(s.items().unwrap().len(), 1);
        assert_eq!(s.items().unwrap()[0].level, Level::Active);

        assert_eq!(s.add("", "GitHub", 7).unwrap_err().to_string(), "invalid");
    }

    #[test]
    fn export_import_round_trip_skips_bad_items() {
        let s = in_memory();
        fix(&s);
        fix(&s);
        let mut items = s.items().unwrap();
        let mut bad = items[0].clone();
        bad.original = "eu acho que".into();
        bad.corrected = "na minha opinião".into();
        items.push(bad);
        let json = serde_json::to_string(&items).unwrap();

        let other = in_memory();
        let parsed: Vec<LearnedItem> = serde_json::from_str(&json).unwrap();
        assert_eq!(other.import(&parsed).unwrap(), 1);
        let got = other.items().unwrap();
        assert_eq!(got.len(), 1);
        assert_eq!((got[0].level, got[0].sessions), (Level::Active, 2));
        // Importing again replaces instead of duplicating.
        other.import(&parsed).unwrap();
        assert_eq!(other.items().unwrap().len(), 1);
    }

    #[test]
    fn file_store_persists() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("learning.db");
        LearningStore::open(&path)
            .unwrap()
            .record_fix("fire crawl", "Firecrawl", 1, "m", "pt", 1)
            .unwrap();
        let items = LearningStore::open(&path).unwrap().items().unwrap();
        assert_eq!(items[0].corrected, "Firecrawl");
    }
}
