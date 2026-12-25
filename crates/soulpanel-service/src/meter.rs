//! How much in what time. Nothing here asks for the time; it is passed in.

use std::time::{Duration, Instant};

const DAY: Duration = Duration::from_hours(24);

/// So much in a time, and so much at once.
#[derive(Debug, Clone, Copy)]
pub struct Rate {
    amount: u64,
    per: Duration,
    burst: Duration,
}

impl Rate {
    /// `amount` in each `per`, and `burst` at once after a rest.
    pub fn new(amount: u64, per: Duration, burst: u64) -> Self {
        let mut rate = Self {
            amount: amount.max(1),
            per,
            burst: Duration::ZERO,
        };
        rate.burst = rate.time(burst);
        rate
    }

    /// How long it takes until this much is allowed again.
    fn time(&self, amount: u64) -> Duration {
        let nanos = self.per.as_nanos() * u128::from(amount) / u128::from(self.amount);
        Duration::from_nanos(u64::try_from(nanos).unwrap_or(u64::MAX))
    }
}

/// What was used up of a [`Rate`].
#[derive(Debug, Clone, Copy)]
pub struct Meter {
    /// When all of it is made up for.
    due: Instant,
}

impl Meter {
    /// Nothing used yet.
    pub fn new(now: Instant) -> Self {
        Self { due: now }
    }

    /// Whether everything is allowed again, so that this need not be remembered.
    pub fn is_rested(&self, now: Instant) -> bool {
        self.due <= now
    }

    /// Whether one more is allowed.
    pub fn allows(&self, rate: &Rate, now: Instant) -> bool {
        self.due.max(now) + rate.time(1) <= now + rate.burst
    }

    /// Uses up `amount` in any case. Gives how long to wait before going on.
    pub fn spend(&mut self, rate: &Rate, amount: u64, now: Instant) -> Duration {
        self.due = self.due.max(now) + rate.time(amount);
        self.due.saturating_duration_since(now + rate.burst)
    }
}

/// An amount within 24 hours, counted from its first use.
#[derive(Debug, Clone, Copy)]
pub struct Day {
    start: Instant,
    used: u64,
}

impl Day {
    /// Nothing used yet.
    pub fn new(now: Instant) -> Self {
        Self {
            start: now,
            used: 0,
        }
    }

    /// What was used in the running 24 hours.
    pub fn used(&self, now: Instant) -> u64 {
        if now.saturating_duration_since(self.start) < DAY {
            self.used
        } else {
            0
        }
    }

    /// Adds to it and gives the sum.
    pub fn add(&mut self, amount: u64, now: Instant) -> u64 {
        let used = self.used(now);
        if used == 0 {
            self.start = now;
        }
        self.used = used.saturating_add(amount);
        self.used
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_burst_is_free_and_then_the_rate_holds() {
        let now = Instant::now();
        let rate = Rate::new(100, Duration::from_secs(1), 1000);
        let mut meter = Meter::new(now);
        assert_eq!(meter.spend(&rate, 1000, now), Duration::ZERO);
        assert!(!meter.allows(&rate, now));
        assert_eq!(meter.spend(&rate, 50, now), Duration::from_millis(500));
        let later = now + Duration::from_millis(600);
        assert!(meter.allows(&rate, later) && !meter.is_rested(later));
        assert!(meter.is_rested(now + Duration::from_millis(10_500)));
    }

    #[test]
    fn a_day_begins_anew_after_24_hours() {
        let now = Instant::now();
        let mut day = Day::new(now);
        day.add(5, now);
        assert_eq!(day.add(5, now + DAY / 2), 10);
        assert_eq!(day.add(5, now + DAY), 5);
    }
}
