//! Threads that wait for plugins, so that a slow one holds up nobody else. There are none while
//! there is nothing to do.

use std::collections::VecDeque;
use std::fmt;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::Duration;

const MOST: usize = 4;
/// A thread without work ends after this time.
const REST: Duration = Duration::from_secs(30);

type Job = Box<dyn FnOnce() + Send>;

/// The threads.
#[derive(Default)]
pub struct Helpers {
    shared: Arc<Shared>,
}

#[derive(Default)]
struct Shared {
    queue: Mutex<Queue>,
    work: Condvar,
}

#[derive(Default)]
struct Queue {
    jobs: VecDeque<Job>,
    threads: Vec<JoinHandle<()>>,
    /// Those that wait for a job.
    resting: usize,
    is_closed: bool,
}

impl fmt::Debug for Helpers {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_tuple("Helpers")
            .field(&self.shared.queue().threads.len())
            .finish()
    }
}

impl Shared {
    fn queue(&self) -> MutexGuard<'_, Queue> {
        self.queue.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn work(&self) {
        let mut queue = self.queue();
        loop {
            if let Some(job) = queue.jobs.pop_front() {
                drop(queue);
                job();
                queue = self.queue();
                continue;
            }
            if queue.is_closed {
                return;
            }
            queue.resting += 1;
            let waited = self.work.wait_timeout(queue, REST);
            let (next, waited) = waited.unwrap_or_else(PoisonError::into_inner);
            queue = next;
            queue.resting -= 1;
            if waited.timed_out() && queue.jobs.is_empty() {
                return;
            }
        }
    }
}

impl Helpers {
    /// Does something beside its caller, once a thread is free.
    pub fn run(&self, job: impl FnOnce() + Send + 'static) {
        let mut queue = self.shared.queue();
        if queue.is_closed {
            return;
        }
        queue.jobs.push_back(Box::new(job));
        queue.threads.retain(|thread| !thread.is_finished());
        if queue.jobs.len() > queue.resting && queue.threads.len() < MOST {
            let shared = Arc::clone(&self.shared);
            let thread = thread::Builder::new().name("soulpanel-help".to_owned());
            // Without another thread those that are there do it later.
            queue.threads.extend(thread.spawn(move || shared.work()));
        }
        drop(queue);
        self.shared.work.notify_one();
    }

    /// Ends all threads, once what they do is done. What waits is not begun any more.
    pub fn close(&self) {
        let mut queue = self.shared.queue();
        queue.is_closed = true;
        queue.jobs.clear();
        let threads = std::mem::take(&mut queue.threads);
        drop(queue);
        self.shared.work.notify_all();
        for thread in threads {
            let _ = thread.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc::channel;

    use super::*;

    #[test]
    fn a_slow_job_holds_up_nobody_and_closing_waits_for_it() {
        let helpers = Helpers::default();
        let (go, gate) = channel::<()>();
        let (said, heard) = channel();
        let slow = said.clone();
        helpers.run(move || {
            let _ = gate.recv();
            slow.send("slow").unwrap();
        });
        for _ in 0..9 {
            let said = said.clone();
            helpers.run(move || said.send("fast").unwrap());
        }
        for _ in 0..9 {
            assert_eq!(heard.recv().unwrap(), "fast");
        }
        assert!(helpers.shared.queue().threads.len() <= MOST);
        go.send(()).unwrap();
        helpers.close();
        assert_eq!(heard.try_recv().unwrap(), "slow");
        helpers.run(|| unreachable!());
    }
}
