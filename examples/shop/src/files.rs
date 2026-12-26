//! The animals as a list in a file, one in each line: `name,kind,weight`. `soulkit_server::panel` has
//! everything about files; here is only what is in one.

use std::io::Write as _;
use std::path::PathBuf;
use std::sync::Arc;

use soulkit_api::panel::{Block, Mark, Pressed};
use soulkit_api::sdk::calls::Data;
use soulkit_api::{Reason, Refused};
use soulkit_server::panel::{Buttons, Export, Files, Import, Plan};

use crate::pages::ANIMALS;
use crate::shop::{Shared, Stock, check, locked};

/// Bytes and lines of a file at most.
const MOST_BYTES: u64 = 256 << 10;
const MOST_LINES: usize = 2000;
/// Letters of a name.
const MOST_NAME: usize = 64;
/// An animal of this weight counts as power, to try out what is asked in the game.
const HEAVY: i64 = 5000;

/// The buttons for files, and their blocks for the page. `folder`: where files lie on their way, if
/// that is not the folder of the plugin.
pub fn buttons(shop: &Arc<Shared>, folder: Option<PathBuf>) -> (Files, Vec<Block>) {
    let mut buttons = Buttons::default();
    let (reads, writes) = (Arc::clone(shop), Arc::clone(shop));
    let import = Import::new(
        "bring",
        "Import animals",
        ["csv"],
        MOST_BYTES,
        move |file| plan(&reads, &file.text()?),
    )
    .mark(Mark::Careful)
    .block(|block| block.help("Lines of name,kind,weight. Animals that are not in it stay."));
    let export = Export::new("take", "Export animals", "animals.csv", move |file| {
        let animals = locked(&writes.inner).state.animals.clone();
        file.line("name,kind,weight")?;
        for (name, held) in &animals {
            let cell = |path: &str| match held.get(path) {
                Some((Data::Text(text), _)) => quoted(text),
                Some((Data::Int(number), _)) => number.to_string(),
                _ => String::new(),
            };
            let line = [quoted(name), cell("kind"), cell("weight")].join(",");
            file.line(&line)?;
        }
        file.flush().map_err(|why| file_error(&why))
    })
    .mark(Mark::Normal);
    let blocks = vec![buttons.import(import), buttons.export(export)];
    (Files::new([(ANIMALS.to_owned(), buttons)], folder), blocks)
}

fn file_error(why: &std::io::Error) -> Refused {
    Refused::new(Reason::NotSaved, why.to_string())
}

/// What a file would do. Nothing has changed yet.
fn plan(shop: &Arc<Shared>, text: &str) -> Result<Plan, Refused> {
    let animals = read(text)?;
    let now = locked(&shop.inner).state.clone();
    let is_new = |(name, _, _): &&Animal| !now.animals.contains_key(name);
    let new = animals.iter().filter(is_new).count();
    let changed = animals.iter().filter(|one| !now.is_same(one)).count() - new;
    let heavy: Vec<_> = animals
        .iter()
        .filter(|(_, _, weight)| *weight >= HEAVY)
        .map(|(name, _, _)| name.clone())
        .collect();
    let said = format!("{} animals, {new} new, {changed} change", animals.len());
    let shop = Arc::clone(shop);
    let plan = Plan::new(said, move |_| {
        locked(&shop.inner).state.take(&animals);
        locked(&shop.changed)();
        Ok(Pressed::text(format!(
            "{} animals are there.",
            animals.len()
        )))
    });
    if heavy.is_empty() {
        return Ok(plan);
    }
    let text = format!("As heavy as an elephant: {}", heavy.join(", "));
    let plan = plan.blocks(vec![Block::text("heavy", text)]);
    Ok(plan.mark(Mark::Power))
}

/// A name, a kind and a weight.
pub type Animal = (String, String, i64);

fn read(text: &str) -> Result<Vec<Animal>, Refused> {
    let mut all = Vec::new();
    for (index, line) in text.lines().enumerate() {
        let wrong =
            |why: &str| Refused::new(Reason::Invalid, format!("Line {}: {why}.", index + 1));
        if index == 0 && line.trim() == "name,kind,weight" || line.trim().is_empty() {
            continue;
        }
        if all.len() == MOST_LINES {
            return Err(wrong("there are too many animals"));
        }
        let cells = cells(line).ok_or_else(|| wrong("a quotation mark is missing"))?;
        let [name, kind, weight] = &cells[..] else {
            return Err(wrong("it is name,kind,weight"));
        };
        if name.is_empty() || name.chars().count() > MOST_NAME || name.contains(char::is_control) {
            return Err(wrong("the animal has no good name"));
        }
        let weight = weight.trim().parse();
        let weight = weight.map_err(|_| wrong("the weight is no number"))?;
        for (path, value) in [
            ("kind", Data::from(&**kind)),
            ("weight", Data::from(weight)),
        ] {
            let is_good = check(ANIMALS, path, &value, 0);
            is_good.map_err(|_| wrong(&format!("the {path} cannot be that")))?;
        }
        all.push((name.clone(), kind.clone(), weight));
    }
    if all.is_empty() {
        return Err(Refused::new(Reason::Invalid, "There are no animals in it."));
    }
    Ok(all)
}

/// The cells of a line. `None`: a quotation mark does not end.
fn cells(line: &str) -> Option<Vec<String>> {
    let mut cells = vec![String::new()];
    let mut is_quoted = false;
    let mut letters = line.chars().peekable();
    while let Some(letter) = letters.next() {
        match letter {
            '"' if is_quoted && letters.next_if_eq(&'"').is_some() => cells.last_mut()?.push('"'),
            '"' => is_quoted = !is_quoted,
            ',' if !is_quoted => cells.push(String::new()),
            _ => cells.last_mut()?.push(letter),
        }
    }
    (!is_quoted).then_some(cells)
}

fn quoted(text: &str) -> String {
    if text.contains([',', '"']) {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text.to_owned()
    }
}

impl Stock {
    fn is_same(&self, (name, kind, weight): &Animal) -> bool {
        self.animals.get(name).is_some_and(|held| {
            let is = |path: &str, value: Data| held.get(path).is_some_and(|(now, _)| *now == value);
            is("kind", Data::from(&**kind)) && is("weight", Data::from(*weight))
        })
    }

    /// Takes over these animals. Those that are the same keep their versions.
    fn take(&mut self, animals: &[Animal]) {
        self.count += 1;
        for one in animals {
            if !self.is_same(one) {
                let (name, kind, weight) = one;
                let values = [
                    ("kind", Data::from(&**kind)),
                    ("weight", Data::from(*weight)),
                ];
                let values = values.map(|(path, value)| (path.to_owned(), (value, self.count)));
                self.animals.insert(name.clone(), values.into());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_list_is_read_as_it_was_written_and_nothing_else() {
        let name = "a \"b\", c";
        let read = |text: &str| read(text).map_err(|no| no.text);
        let animal = (name.to_owned(), "ape".to_owned(), 5);
        let line = format!("name,kind,weight\n{},ape,5\r\n\n", quoted(name));
        assert_eq!(read(&line), Ok(vec![animal]));
        for (text, line) in [
            ("leo,lion,1\nleo,lion", "Line 2"),
            ("leo,tree,1", "Line 1: the kind"),
            ("leo,lion,0", "Line 1: the weight"),
            ("leo,lion,many", "Line 1: the weight"),
            (",lion,1", "Line 1: the animal"),
            ("\"leo,lion,1", "Line 1: a quotation"),
            ("", "There are no animals"),
        ] {
            assert!(read(text).unwrap_err().starts_with(line), "{text}");
        }
        assert!(read(&"leo,lion,1\n".repeat(MOST_LINES + 1)).is_err());
    }
}
