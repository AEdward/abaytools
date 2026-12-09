//! AI summary and translation, on this computer: llama.cpp (bundled `llama` engine, MIT) runs
//! Qwen2.5 1.5B Instruct (Apache-2.0, downloaded once like the other AI models). Long texts are
//! cut into pieces at paragraph breaks; summaries of the pieces are then summarised together.

use super::models::{self, ModelId};
use super::sidecar;
use crate::error::{AppError, AppResult};
use crate::fs_utils::WorkDir;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::Duration;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SummaryLength {
    /// A few sentences and key points.
    Short,
    /// Section by section.
    Detailed,
}

/// Languages offered for translation (names the model understands well).
pub const LANGUAGES: &[&str] = &[
    "English", "Amharic", "Arabic", "Chinese", "Dutch", "French", "German", "Hindi", "Indonesian", "Italian", "Japanese", "Korean", "Polish", "Portuguese",
    "Russian", "Spanish", "Swahili", "Turkish", "Ukrainian", "Vietnamese",
];

/// Characters per piece: fits the model's window with room for the answer.
pub const PIECE: usize = 6000;
/// Longest text we take (about 300 pages); more would take hours on a normal PC.
pub const MAX_CHARS: usize = 600_000;

/// Cuts text into pieces of at most `max` characters, at paragraph (else line, else word)
/// breaks. Pure.
pub fn pieces(text: &str, max: usize) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut cur = String::new();
    let flush = |cur: &mut String, out: &mut Vec<String>| {
        if !cur.trim().is_empty() {
            out.push(cur.trim().to_string());
        }
        cur.clear();
    };
    for para in text.split("\n\n") {
        if cur.chars().count() + para.chars().count() + 2 > max {
            flush(&mut cur, &mut out);
        }
        if para.chars().count() > max {
            // A very long paragraph: split by words.
            for word in para.split_whitespace() {
                if cur.chars().count() + word.chars().count() + 1 > max {
                    flush(&mut cur, &mut out);
                }
                cur.push_str(word);
                cur.push(' ');
            }
            continue;
        }
        cur.push_str(para);
        cur.push_str("\n\n");
    }
    flush(&mut cur, &mut out);
    out
}

/// Qwen's chat format. Pure.
pub fn chat(system: &str, user: &str) -> String {
    format!("<|im_start|>system\n{system}<|im_end|>\n<|im_start|>user\n{user}<|im_end|>\n<|im_start|>assistant\n")
}

pub fn summary_prompt(piece: &str, length: SummaryLength, part: Option<(usize, usize)>) -> String {
    let what = match length {
        SummaryLength::Short => "Write a short summary (3-5 sentences), then the key points as a bulleted list of at most 7 items.",
        SummaryLength::Detailed => "Write a detailed summary that follows the document's sections, with a heading per section and bullet points for the important facts, numbers, names and dates.",
    };
    let part = part.map(|(i, n)| format!(" This is part {i} of {n} of a longer document.")).unwrap_or_default();
    chat(
        &format!("You summarise documents accurately. Use only facts from the text. Answer in the same language as the text, in Markdown.{part}"),
        &format!("{what}\n\nText:\n\"\"\"\n{piece}\n\"\"\""),
    )
}

pub fn combine_prompt(summaries: &[String], length: SummaryLength) -> String {
    let joined = summaries.iter().enumerate().map(|(i, s)| format!("Part {}:\n{s}", i + 1)).collect::<Vec<_>>().join("\n\n");
    let what = match length {
        SummaryLength::Short => "Combine these partial summaries into one short summary (3-5 sentences) and at most 7 key points.",
        SummaryLength::Detailed => "Combine these partial summaries into one detailed, well-organised summary with headings and bullet points. Remove repetition.",
    };
    chat("You summarise documents accurately. Use only the facts given. Answer in Markdown, in the same language as the summaries.", &format!("{what}\n\n{joined}"))
}

pub fn translate_prompt(piece: &str, to: &str) -> String {
    chat(
        &format!("You are a professional translator. Translate the user's text into {to}. Keep the meaning, names, numbers and paragraph breaks. Reply with the translation only."),
        piece,
    )
}

/// `llama-completion` arguments: prompt from a file, answer on stdout, no chat loop. Pure.
pub fn llama_args(model: &Path, prompt: &Path, max_tokens: u32, threads: usize) -> Vec<String> {
    let s = |x: &str| x.to_string();
    vec![
        s("-m"),
        model.to_string_lossy().into_owned(),
        s("-f"),
        prompt.to_string_lossy().into_owned(),
        s("-n"),
        max_tokens.to_string(),
        s("-c"),
        s("8192"),
        s("-t"),
        threads.to_string(),
        s("--temp"),
        s("0.2"),
        s("--top-p"),
        s("0.9"),
        s("--repeat-penalty"),
        s("1.1"),
        s("-no-cnv"),
        s("--no-display-prompt"),
        s("--no-warmup"),
    ]
}

/// Removes the end-of-turn marker and the runner's own trailing lines. Pure.
pub fn clean_answer(raw: &str) -> String {
    let cut = raw.find("<|im_end|>").map_or(raw, |i| &raw[..i]);
    cut.trim_end_matches(|c: char| c.is_whitespace() || c == '\u{0}').replace("[end of text]", "").trim().to_string()
}

async fn ask(model: &Path, work: &WorkDir, prompt: &str, max_tokens: u32) -> AppResult<String> {
    let file = work.path().join("prompt.txt");
    std::fs::write(&file, prompt)?;
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get()).clamp(2, 8);
    let cmd = sidecar::command("llama", &llama_args(model, &file, max_tokens, threads))?;
    // A piece takes seconds to a few minutes on an ordinary PC.
    let out = sidecar::run_with_timeout(cmd, "The AI engine", Duration::from_secs(900)).await?;
    Ok(clean_answer(&String::from_utf8_lossy(&out)))
}

fn check_text(text: &str) -> AppResult<()> {
    if text.trim().chars().count() < 20 {
        return Err(AppError::Unsupported("there is (almost) no text to work with. A scanned PDF needs Make searchable (OCR) first.".into()));
    }
    if text.chars().count() > MAX_CHARS {
        return Err(AppError::Unsupported(format!("this document is too long for the on-device AI (up to about {} pages)", MAX_CHARS / 2000)));
    }
    Ok(())
}

/// Summary as Markdown. `progress` 0..1; `cancelled` checked between pieces.
pub async fn summarize(text: &str, length: SummaryLength, progress: &(dyn Fn(f32) + Sync), cancelled: &(dyn Fn() -> bool + Sync)) -> AppResult<String> {
    check_text(text)?;
    let model = models::require(ModelId::Assistant)?;
    let work = WorkDir::new()?;
    let parts = pieces(text, PIECE);
    let tokens = if length == SummaryLength::Short { 400 } else { 900 };
    if parts.len() == 1 {
        return ask(&model, &work, &summary_prompt(&parts[0], length, None), tokens).await;
    }
    let n = parts.len();
    let mut sums = Vec::with_capacity(n);
    for (i, p) in parts.iter().enumerate() {
        if cancelled() {
            return Err(AppError::Cancelled);
        }
        sums.push(ask(&model, &work, &summary_prompt(p, SummaryLength::Short, Some((i + 1, n))), 350).await?);
        progress((i + 1) as f32 / (n + 1) as f32);
    }
    // Many parts: summarise the summaries in groups first so the final prompt still fits.
    while sums.join("\n\n").chars().count() > PIECE {
        let mut next = Vec::new();
        for group in sums.chunks(8) {
            next.push(ask(&model, &work, &combine_prompt(group, SummaryLength::Short), 400).await?);
        }
        sums = next;
    }
    ask(&model, &work, &combine_prompt(&sums, length), tokens).await
}

/// Translation of the whole text, piece by piece, keeping paragraph breaks.
pub async fn translate(text: &str, to: &str, progress: &(dyn Fn(f32) + Sync), cancelled: &(dyn Fn() -> bool + Sync)) -> AppResult<String> {
    check_text(text)?;
    if !LANGUAGES.contains(&to) {
        return Err(AppError::InvalidOptions("choose a language from the list".into()));
    }
    let model = models::require(ModelId::Assistant)?;
    let work = WorkDir::new()?;
    // Smaller pieces: the translation is about as long as the original.
    let parts = pieces(text, 2500);
    let mut out = Vec::with_capacity(parts.len());
    for (i, p) in parts.iter().enumerate() {
        if cancelled() {
            return Err(AppError::Cancelled);
        }
        out.push(ask(&model, &work, &translate_prompt(p, to), 2000).await?);
        progress((i + 1) as f32 / parts.len() as f32);
    }
    Ok(out.join("\n\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pieces_break_at_paragraphs_and_words() {
        let text = format!("{}\n\n{}\n\n{}", "a".repeat(40), "b".repeat(40), "c ".repeat(60));
        let p = pieces(&text, 90);
        assert_eq!(p[0], format!("{}\n\n{}", "a".repeat(40), "b".repeat(40)));
        assert!(p.iter().all(|x| x.chars().count() <= 90), "{p:?}");
        assert_eq!(p.concat().matches('c').count(), 60, "nothing lost");
        assert!(pieces("   \n\n  ", 10).is_empty());
    }

    #[test]
    fn prompts_use_the_chat_format() {
        let s = summary_prompt("Hello", SummaryLength::Short, Some((2, 5)));
        assert!(s.starts_with("<|im_start|>system\n") && s.ends_with("<|im_start|>assistant\n"));
        assert!(s.contains("part 2 of 5") && s.contains("\"\"\"\nHello\n\"\"\""));
        assert!(translate_prompt("Selam", "French").contains("into French"));
        assert!(combine_prompt(&["x".into(), "y".into()], SummaryLength::Detailed).contains("Part 2:\ny"));
    }

    #[test]
    fn llama_arguments_and_answer_cleanup() {
        let a = llama_args(Path::new("m.gguf"), Path::new("p.txt"), 400, 6);
        assert_eq!(&a[..4], ["-m", "m.gguf", "-f", "p.txt"]);
        assert!(a.windows(2).any(|w| w == ["-n", "400"]) && a.contains(&"-no-cnv".to_string()) && a.contains(&"--no-display-prompt".to_string()));
        assert_eq!(clean_answer("Summary text.<|im_end|>\n[end of text]\n"), "Summary text.");
        assert_eq!(clean_answer("  Bonjour [end of text]"), "Bonjour");
    }

    #[test]
    fn rejects_empty_and_huge_texts() {
        assert!(check_text("short").is_err());
        assert!(check_text(&"x".repeat(MAX_CHARS + 1)).is_err());
        assert!(check_text(&"word ".repeat(100)).is_ok());
    }
}
