//! What `SoulPanel` itself says on the page is in the language of the page.

use std::fmt::Write as _;
use std::fs;
use std::path::Path;

use soulkit_api::sdk::data;

use super::shop::Way;
use super::{Scene, at, save, set};

#[test]
fn refusals_and_the_log_follow_the_language_of_the_page() {
    let scene = Scene::new("words", &[("shop", Way::Fine)]);
    let hidden = data!({ "ask": "page", "plugin": "shop", "page": "cellar" });
    let log = data!({ "ask": "log", "count": 1 });
    scene.save(&save("a", vec![set("shop", "price", 20, "1")]));
    let said = || {
        let refused = scene.ask(&hidden);
        assert_eq!(at(&refused, "refused"), &"not-found".into());
        (
            at(&refused, "text").clone(),
            at(&scene.ask(&log), "log/0/text").clone(),
        )
    };
    let english = said();
    assert_eq!(english.1, "shop: saved".into());
    scene.desk.speaks("de");
    let german = said();
    assert_eq!(german.1, "shop: gespeichert".into());
    assert_ne!(german.0, english.0);
    // A language nobody has written yet.
    scene.desk.speaks("fr");
    assert_eq!(said(), english);
    // A line of a version that kept only the English text.
    let journal = scene.folder.join("log");
    for file in fs::read_dir(journal).unwrap() {
        let file = file.unwrap().path();
        let mut lines = String::new();
        for line in fs::read_to_string(&file).unwrap().lines() {
            let mut line: serde_json::Value = serde_json::from_str(line).unwrap();
            line.as_object_mut().unwrap().remove("keys");
            writeln!(lines, "{line}").unwrap();
        }
        fs::write(&file, lines).unwrap();
    }
    scene.desk.speaks("de");
    assert_eq!(said(), (german.0, english.1));
}

/// The texts between quotes in a file, without comments and tests, each with its line.
fn literals(code: &str) -> Vec<(usize, String)> {
    let mut all = Vec::new();
    let mut open: Option<(usize, String)> = None;
    for (number, line) in (1..).zip(code.lines()) {
        if line == "#[cfg(test)]" {
            break;
        }
        if open.is_none() && line.trim_start().starts_with("//") {
            continue;
        }
        let line = line.replace("'\"'", "").replace("'\\\"'", "");
        let mut letters = line.chars();
        while let Some(letter) = letters.next() {
            match (&mut open, letter) {
                (None, '"') => open = Some((number, String::new())),
                (None, _) => {}
                (Some(_), '"') => all.extend(open.take()),
                (Some((_, text)), '\\') => text.extend(letters.next().map(|_| ' ')),
                (Some((_, text)), letter) => text.push(letter),
            }
        }
    }
    all
}

/// Whether a text is a sentence for people: `Nobody may do this.`
fn is_sentence(text: &str) -> bool {
    text.starts_with(|letter: char| letter.is_ascii_uppercase() || letter == '{')
        && text.trim_end().ends_with(['.', '?', '!'])
        && text.split_whitespace().count() > 2
}

fn look(folder: &Path, wrong: &mut Vec<String>) {
    for entry in fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_str().unwrap();
        // The reference is a page of the documentation.
        if path.is_dir() && name != "tests" {
            look(&path, wrong);
        } else if path.extension().is_some_and(|end| end == "rs")
            && !["tests.rs", "reference.rs"].contains(&name)
        {
            let code = fs::read_to_string(&path).unwrap();
            let texts = literals(&code);
            let texts = texts.iter().filter(|(_, text)| is_sentence(text));
            wrong.extend(texts.map(|(line, text)| format!("{}:{line} {text}", path.display())));
            // Only `refusal.rs` makes what is sent, and `save/mod.rs` reads what a plugin has said.
            let may_refuse = path.ends_with("refusal.rs") || path.ends_with("save/mod.rs");
            if !may_refuse && code.contains("Refused::new(") {
                wrong.push(format!("{} Refused::new", path.display()));
            }
        }
    }
}

#[test]
fn no_text_for_people_stands_in_the_code() {
    let code = r#"
        // "Not this one."
        refuse("Nobody may do this.", '"', "a.key");
        refuse("{name} is not \
            \"here\".");"#;
    let texts = literals(code);
    let found = texts.iter().filter(|(_, text)| is_sentence(text));
    assert_eq!(found.map(|(line, _)| *line).collect::<Vec<_>>(), [3, 4]);
    let mut wrong = Vec::new();
    let core = Path::new(env!("CARGO_MANIFEST_DIR"));
    look(&core.join("src"), &mut wrong);
    look(&core.join("../soulpanel/src"), &mut wrong);
    let wrong = wrong.join("\n");
    assert!(
        wrong.is_empty(),
        "Texts for people belong into lang/en_us.json, as `Message::new(key)`:\n{wrong}"
    );
}
