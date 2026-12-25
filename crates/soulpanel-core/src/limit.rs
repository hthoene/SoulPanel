//! How much may come in a time: a bucket that fills up again.

use std::time::Instant;

#[derive(Debug)]
pub struct Bucket {
    most: f64,
    a_second: f64,
    left: f64,
    since: Instant,
}

impl Bucket {
    pub fn new(most: f64, a_second: f64, now: Instant) -> Self {
        Self {
            most,
            a_second,
            left: most,
            since: now,
        }
    }

    /// Takes one, if there is one.
    pub fn take(&mut self, now: Instant) -> bool {
        let passed = now.saturating_duration_since(self.since).as_secs_f64();
        self.left = (self.left + passed * self.a_second).min(self.most);
        self.since = now;
        let has = self.left >= 1.0;
        if has {
            self.left -= 1.0;
        }
        has
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[test]
    fn what_was_taken_comes_back_with_time() {
        let start = Instant::now();
        let mut bucket = Bucket::new(2.0, 0.5, start);
        assert_eq!([0; 3].map(|_| bucket.take(start)), [true, true, false]);
        assert!(!bucket.take(start + Duration::from_secs(1)));
        assert!(bucket.take(start + Duration::from_secs(3)));
        let later = start + Duration::from_secs(1000);
        assert_eq!([0; 3].map(|_| bucket.take(later)), [true, true, false]);
    }
}
