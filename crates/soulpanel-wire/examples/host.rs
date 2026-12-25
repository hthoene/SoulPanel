//! One session over standard input and output, for `site/tests/talk.ts`: a line for each thing the
//! service or the person does, and one for each step. Questions are answered with their own body.
//!
//! In: `came 1`, `left 1`, `from 1 <hex>`, `type <code>`, `restart`, `new`. Out: `link <text>`,
//! `to 1 <hex>`, `dismiss 1 <why>`, `waits <browser>`, `opened <browser>`, `typed <what>`.

use std::io::{BufRead, Write, stdin, stdout};

use ring::rand::SystemRandom;
use soulpanel_wire::{Host, Invitation, Refused, Step};

fn unhex(text: &str) -> Vec<u8> {
    let digit = |b: u8| {
        char::from(b)
            .to_digit(16)
            .and_then(|d| u8::try_from(d).ok())
            .unwrap_or(0)
    };
    text.as_bytes()
        .as_chunks()
        .0
        .iter()
        .map(|[high, low]| digit(*high) << 4 | digit(*low))
        .collect()
}

fn hex(bytes: &[u8]) -> String {
    bytes
        .iter()
        .fold(String::new(), |text, byte| text + &format!("{byte:02x}"))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let random = SystemRandom::new();
    let start = || Invitation::new(&random).map(|i| Host::new(i, None, "0.1.0", &["echo-1"]));
    let mut host = start()?;
    let mut out = stdout().lock();
    writeln!(out, "link {}", host.invitation().link())?;
    for line in stdin().lock().lines() {
        let line = line?;
        let mut words = line.split(' ');
        let word = words.next().unwrap_or_default();
        let mut number = || words.next().unwrap_or_default().parse::<u32>();
        let mut steps = match word {
            "came" => host.came(number()?),
            "left" => {
                host.left(number()?);
                Vec::new()
            }
            "from" => {
                let at = number()?;
                host.receive(at, unhex(words.next().unwrap_or_default()), |_| false)
            }
            "type" => {
                let (typed, steps) = host.typed(words.next().unwrap_or_default());
                writeln!(out, "typed {typed:?}")?;
                steps
            }
            "restart" => {
                let kept = Invitation::read(&host.invitation().write(), &random)?;
                host = Host::new(kept, host.inside(), "0.1.0", &[]);
                Vec::new()
            }
            "new" => {
                host = start()?;
                writeln!(out, "link {}", host.invitation().link())?;
                Vec::new()
            }
            other => return Err(format!("unknown word {other}").into()),
        };
        while !steps.is_empty() {
            for step in std::mem::take(&mut steps) {
                match step {
                    Step::Send(at, bytes) => writeln!(out, "to {at} {}", hex(&bytes))?,
                    Step::Dismiss(at, why) => {
                        writeln!(out, "dismiss {at} {}", why.map_or("", Refused::word))?;
                    }
                    Step::Waits(details) => writeln!(out, "waits {}", details.browser)?,
                    Step::Opened(_, details) => writeln!(out, "opened {}", details.browser)?,
                    Step::Asked(number, body) => steps.extend(host.answer(number, &body)?),
                }
            }
        }
        out.flush()?;
    }
    Ok(())
}
