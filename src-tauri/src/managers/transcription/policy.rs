//! How audio is decoded: the one place the model's traits and the settings
//! choose between streaming, long-form chunking and a single run.

use crate::engine_supervisor::LoadedInfo;

/// What a model can do that decides how its audio is decoded.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ModelTraits {
    /// Decodes audio incrementally as it is recorded.
    pub streaming: bool,
    /// Keeps its accuracy on audio longer than its native window in one run
    /// (whisper today).
    pub long_form: bool,
}

impl ModelTraits {
    /// The loaded model's own traits: the authority once a model is loaded.
    pub fn of(info: &LoadedInfo) -> Self {
        Self {
            streaming: info.capabilities.supports_streaming,
            long_form: info.supports_long_form,
        }
    }
}

/// How a recording is decoded while it is still going.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LiveDecode {
    /// The model decodes the audio as it arrives.
    Stream,
    /// Long audio is cut at pauses and each chunk decoded once its cut is
    /// certain.
    Chunked,
    /// Nothing until the recording stops; then it is decoded in batch.
    None,
}

/// How a whole clip is decoded: a recording without a live result, a
/// re-transcribed history entry, or a file from the CLI.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BatchDecode {
    /// Cut at pauses into chunks of about 30 s, each decoded in turn; a clip
    /// of 40 s or less is one chunk.
    Chunked,
    /// One run.
    Whole,
}

/// Streaming wins: a streaming model handles long audio itself. Otherwise
/// long audio is chunked unless the model keeps its accuracy on it.
pub fn live_decode(model: ModelTraits, long_form_chunking: bool) -> LiveDecode {
    if model.streaming {
        LiveDecode::Stream
    } else if long_form_chunking && !model.long_form {
        LiveDecode::Chunked
    } else {
        LiveDecode::None
    }
}

/// As [`live_decode`], for a recording that must show text while it records
/// (the Live Composer): a model that can't stream is chunked with previews,
/// even one that keeps its accuracy on long audio.
pub fn live_decode_for(model: ModelTraits, long_form_chunking: bool, preview: bool) -> LiveDecode {
    if preview && !model.streaming {
        LiveDecode::Chunked
    } else {
        live_decode(model, long_form_chunking)
    }
}

/// As live, except that a streaming model takes a whole clip in one run, as
/// it did before long-form chunking existed.
pub fn batch_decode(model: ModelTraits, long_form_chunking: bool) -> BatchDecode {
    if long_form_chunking && !model.long_form && !model.streaming {
        BatchDecode::Chunked
    } else {
        BatchDecode::Whole
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const STREAMING: ModelTraits = ModelTraits {
        streaming: true,
        long_form: false,
    };
    const WHISPER: ModelTraits = ModelTraits {
        streaming: false,
        long_form: true,
    };
    const PARAKEET: ModelTraits = ModelTraits {
        streaming: false,
        long_form: false,
    };

    #[test]
    fn quick_dictation_keeps_its_live_decode() {
        assert_eq!(live_decode_for(STREAMING, true, false), LiveDecode::Stream);
        assert_eq!(live_decode_for(WHISPER, true, false), LiveDecode::None);
        assert_eq!(live_decode_for(PARAKEET, true, false), LiveDecode::Chunked);
        assert_eq!(live_decode_for(PARAKEET, false, false), LiveDecode::None);
    }

    #[test]
    fn the_composer_always_decodes_live() {
        // A streaming model streams; anything else is chunked with previews,
        // whatever the long-form chunking setting says.
        assert_eq!(live_decode_for(STREAMING, false, true), LiveDecode::Stream);
        assert_eq!(live_decode_for(WHISPER, false, true), LiveDecode::Chunked);
        assert_eq!(live_decode_for(PARAKEET, false, true), LiveDecode::Chunked);
    }
}
