use soulpanel_core::Scope;

use super::{SOULPANEL, USE, opened};
use crate::Command;

pub const COMMAND: Command = Command::new(&["open"], USE, |_, call| opened(call, Scope::default()))
    .within(&SOULPANEL)
    .text("open");
