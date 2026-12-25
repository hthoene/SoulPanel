use soulpanel_core::ask::Said;

use super::answer::{Input, say};
use super::{SOULPANEL, USE};
use crate::Command;

pub const COMMAND: Command = Command::new(&["refuse"], USE, |given, call| {
    say(&Input::read(given)?, call, Said::No)
})
.within(&SOULPANEL)
.text("refuse")
.takes(Input::PARAMS);
