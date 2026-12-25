use soulpanel_core::ask::Said;

use super::answer::{Input, say};
use super::{SOULPANEL, USE};
use crate::Command;

pub const COMMAND: Command = Command::new(&["allow"], USE, |given, call| {
    say(&Input::read(given)?, call, Said::Yes)
})
.within(&SOULPANEL)
.text("allow")
.takes(Input::PARAMS);
