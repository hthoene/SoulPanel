//! How long to wait before connecting again (protocol.md, section 5).

use std::time::Duration;

const MOST: u64 = 30_000;
/// The service has said that it stops. All its servers come back at about the same time.
const RESTART: u16 = 4009;
const AFTER_RESTART: u64 = 10_000;

/// The time before an attempt, by how many have failed one after the other and the code the last
/// connection ended with. `random` spreads it over the second half, so that not everybody comes in
/// the same second.
pub fn pause(failed: u32, code: Option<u16>, random: u64) -> Duration {
    let whole = 1000_u64
        .checked_shl(failed.min(10))
        .unwrap_or(MOST)
        .min(MOST);
    let least = if code == Some(RESTART) {
        AFTER_RESTART
    } else {
        0
    };
    let whole = whole.max(least * 2);
    Duration::from_millis(whole / 2 + random % (whole / 2 + 1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waiting_grows_and_is_spread() {
        let ends = |failed, code| {
            let all = (0..20_000).map(|random| pause(failed, code, random).as_millis());
            (all.clone().min().unwrap(), all.max().unwrap())
        };
        assert_eq!(ends(0, None), (500, 1000));
        assert_eq!(ends(3, None), (4000, 8000));
        assert_eq!(ends(u32::MAX, None), (15_000, 30_000));
        assert_eq!(ends(0, Some(4009)), (10_000, 20_000));
    }
}
