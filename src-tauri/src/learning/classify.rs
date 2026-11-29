//! Tells a recognition fix ("Cloud Code" → "Claude Code") apart from the user
//! rewriting what they said ("eu acho que" → "na minha opinião"). Pure
//! functions; only a fix is ever learned.

use natural::phonetics::soundex;
use strsim::levenshtein;

use crate::audio_toolkit::text::build_match_key;

/// Longest phrase, in words, on either side of a fix.
pub const MAX_WORDS: usize = 3;
/// Normalized edit distance (lower is closer) a fix must stay under; a sound-alike
/// pair (same Soundex) counts as much closer, as in `apply_custom_words`.
const MAX_DISTANCE: f64 = 0.35;
/// The same, when the corrected text looks like a term ("OpenBot", "GPT-5").
const MAX_DISTANCE_TERM: f64 = 0.5;

/// Trims surrounding spaces and punctuation and collapses inner spaces, so
/// "Cloud Code," and "cloud  code" are the same phrase.
pub fn clean(s: &str) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim_matches(|c: char| !c.is_alphanumeric())
        .to_string()
}

/// Inner capitals ("GitHub"), all-caps of two letters or more ("AWS") or digits
/// ("GPT5"): spelled the way a name or product is, not a dictionary word.
pub fn looks_like_term(s: &str) -> bool {
    s.split_whitespace().any(|w| {
        let letters: Vec<char> = w.chars().filter(|c| c.is_alphabetic()).collect();
        let inner_capital = letters.iter().skip(1).any(|c| c.is_uppercase());
        let all_caps = letters.len() >= 2 && letters.iter().all(|c| c.is_uppercase());
        inner_capital || all_caps || w.chars().any(|c| c.is_ascii_digit())
    })
}

/// Whether replacing `original` (as recognized) with `corrected` (as the user
/// left it) fixes a recognition error. Insertions and deletions never do.
pub fn is_recognition_fix(original: &str, corrected: &str) -> bool {
    let (original, corrected) = (clean(original), clean(corrected));
    let words = |s: &str| s.split_whitespace().count();
    if original.is_empty()
        || corrected.is_empty()
        || original == corrected
        || words(&original) > MAX_WORDS
        || words(&corrected) > MAX_WORDS
    {
        return false;
    }

    let term = looks_like_term(&corrected);
    let (a, b) = (build_match_key(&original), build_match_key(&corrected));
    if a.is_empty() || b.is_empty() {
        return false;
    }
    if a == b {
        // Same letters: joined words ("Fire Crawl" → "Firecrawl") or a term's
        // casing ("github" → "GitHub") are fixes; "casa" → "Casa" is not.
        return words(&original) != words(&corrected) || term;
    }

    let max_len = a.chars().count().max(b.chars().count()) as f64;
    let mut distance = levenshtein(&a, &b) as f64 / max_len;
    let ascii = |k: &str| k.chars().all(|c| c.is_ascii_alphabetic());
    if ascii(&a) && ascii(&b) && soundex(&a, &b) {
        distance *= 0.3;
    }
    distance
        < if term {
            MAX_DISTANCE_TERM
        } else {
            MAX_DISTANCE
        }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn brief_examples_are_fixes() {
        for (o, c) in [
            ("Cloud Code", "Claude Code"),
            ("cloud code,", "Claude Code,"),
            ("Open Bote", "OpenBot"),
            ("Fire Crawl", "Firecrawl"),
            ("Guit Hub", "GitHub"),
            ("github", "GitHub"),
            ("cloud", "Claude"),
        ] {
            assert!(is_recognition_fix(o, c), "{o} → {c} should be a fix");
        }
    }

    #[test]
    fn rewrites_and_trivial_edits_are_not() {
        for (o, c) in [
            ("eu acho que", "na minha opinião"),
            ("amanhã", "na sexta-feira"),
            ("casa", "carro"),
            ("casa", "Casa"),
            ("casa", "casa."),
            ("Cloud Code", ""),
            ("", "Claude Code"),
            ("uma frase bem longa aqui", "uma frase bem longa ali"),
        ] {
            assert!(!is_recognition_fix(o, c), "{o} → {c} should not be a fix");
        }
    }

    #[test]
    fn clean_trims_and_collapses() {
        assert_eq!(clean("  Cloud   Code, "), "Cloud Code");
        assert_eq!(clean("(GPT-5)"), "GPT-5");
    }

    #[test]
    fn terms() {
        assert!(looks_like_term("GitHub"));
        assert!(looks_like_term("AWS"));
        assert!(looks_like_term("GPT 5"));
        assert!(!looks_like_term("Claude Code"));
        assert!(!looks_like_term("A casa"));
    }
}
