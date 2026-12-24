//! Job queue (spec §4.2). Jobs run on the async runtime, never on the UI thread.
//! Concurrency is limited by a semaphore; each job has a cancellation token.
//! Cancelling drops the runner's future, so engines must spawn children with
//! `kill_on_drop(true)` and write to a temp path (cleaned up on drop).

pub mod runner;

use crate::error::AppError;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ToolId {
    Video,
    Image,
    Docs,
    Pdf,
    Compress,
    Recorder,
    Screenshot,
    Audio,
}

impl ToolId {
    pub const ALL: [ToolId; 8] = [Self::Video, Self::Image, Self::Docs, Self::Pdf, Self::Compress, Self::Recorder, Self::Screenshot, Self::Audio];

    /// The id used in licenses and the UI ("video", "pdf", ...).
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Video => "video",
            Self::Image => "image",
            Self::Docs => "docs",
            Self::Pdf => "pdf",
            Self::Compress => "compress",
            Self::Recorder => "recorder",
            Self::Screenshot => "screenshot",
            Self::Audio => "audio",
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum JobStatus {
    Queued,
    Running { progress: f32 },
    Done { outputs: Vec<PathBuf> },
    Failed { error: String },
    Cancelled,
}

impl JobStatus {
    pub fn is_finished(&self) -> bool {
        matches!(self, Self::Done { .. } | Self::Failed { .. } | Self::Cancelled)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: Uuid,
    pub tool: ToolId,
    pub inputs: Vec<PathBuf>,
    pub output_dir: PathBuf,
    pub options: serde_json::Value,
    pub status: JobStatus,
}

/// Sent to the frontend as `job://progress` / `job://status`.
#[derive(Debug, Clone, Serialize)]
#[serde(untagged)]
pub enum JobEvent {
    Progress { id: Uuid, progress: f32 },
    Status { id: Uuid, status: JobStatus },
}

pub type Emit = Arc<dyn Fn(JobEvent) + Send + Sync>;
pub type JobResult = Result<Vec<PathBuf>, AppError>;
pub type JobFuture = Pin<Box<dyn Future<Output = JobResult> + Send>>;
/// Does the actual work for one job. Chosen per tool.
pub type Runner = Arc<dyn Fn(JobCtx) -> JobFuture + Send + Sync>;

/// Jobs kept in memory before finished ones are dropped.
const MAX_KEPT_JOBS: usize = 500;

struct Inner {
    jobs: Mutex<HashMap<Uuid, (Job, CancellationToken)>>,
    permits: Arc<Semaphore>,
    /// Current permit total, so it can be raised or lowered when the license changes.
    max_parallel: Mutex<usize>,
    emit: Emit,
}

impl Inner {
    fn set_status(&self, id: Uuid, status: JobStatus) {
        if let Some((job, _)) = self.jobs.lock().unwrap().get_mut(&id) {
            job.status = status.clone();
        }
        (self.emit)(JobEvent::Status { id, status });
    }
}

/// What a runner gets: its job, a cancel token and a progress reporter.
/// Cloneable so blocking (CPU-heavy) work can report progress from another thread.
#[derive(Clone)]
pub struct JobCtx {
    pub job: Job,
    pub cancel: CancellationToken,
    inner: Arc<Inner>,
}

impl JobCtx {
    pub fn progress(&self, p: f32) {
        let p = p.clamp(0.0, 1.0);
        if let Some((job, _)) = self.inner.jobs.lock().unwrap().get_mut(&self.job.id) {
            job.status = JobStatus::Running { progress: p };
        }
        (self.inner.emit)(JobEvent::Progress { id: self.job.id, progress: p });
    }
}

#[derive(Clone)]
pub struct JobQueue {
    inner: Arc<Inner>,
}

impl JobQueue {
    pub fn new(max_parallel: usize, emit: Emit) -> Self {
        Self {
            inner: Arc::new(Inner {
                jobs: Mutex::new(HashMap::new()),
                permits: Arc::new(Semaphore::new(max_parallel.max(1))),
                max_parallel: Mutex::new(max_parallel.max(1)),
                emit,
            }),
        }
    }

    /// Changes how many jobs run at once (free: 1, paid: up to 4). Running jobs are not
    /// interrupted; when lowering, the extra permits are retired as jobs finish.
    pub fn set_max_parallel(&self, n: usize) {
        let n = n.max(1);
        let mut cur = self.inner.max_parallel.lock().unwrap();
        if n > *cur {
            self.inner.permits.add_permits(n - *cur);
        } else if n < *cur {
            let (permits, retire) = (self.inner.permits.clone(), (*cur - n) as u32);
            tauri::async_runtime::spawn(async move {
                if let Ok(p) = permits.acquire_many_owned(retire).await {
                    p.forget();
                }
            });
        }
        *cur = n;
    }

    pub fn max_parallel(&self) -> usize {
        *self.inner.max_parallel.lock().unwrap()
    }

    /// One job per input file. Returns the new job ids in input order.
    pub fn enqueue(
        &self,
        tool: ToolId,
        inputs: Vec<PathBuf>,
        output_dir: PathBuf,
        options: serde_json::Value,
        runner: Runner,
    ) -> Vec<Uuid> {
        inputs
            .into_iter()
            .map(|input| self.enqueue_one(tool, vec![input], output_dir.clone(), options.clone(), runner.clone()))
            .collect()
    }

    /// A single job over several inputs (e.g. images combined into one PDF).
    pub fn enqueue_one(
        &self,
        tool: ToolId,
        inputs: Vec<PathBuf>,
        output_dir: PathBuf,
        options: serde_json::Value,
        runner: Runner,
    ) -> Uuid {
        let job = Job { id: Uuid::new_v4(), tool, inputs, output_dir, options, status: JobStatus::Queued };
        let id = job.id;
        let token = CancellationToken::new();
        {
            let mut jobs = self.inner.jobs.lock().unwrap();
            // Finished jobs are history only; forget them once the list gets long.
            if jobs.len() >= MAX_KEPT_JOBS {
                jobs.retain(|_, (j, _)| !j.status.is_finished());
            }
            jobs.insert(id, (job.clone(), token.clone()));
        }
        tauri::async_runtime::spawn(run_job(self.inner.clone(), job, token, runner));
        id
    }

    /// Returns false if the job is unknown or already finished.
    pub fn cancel(&self, id: Uuid) -> bool {
        match self.inner.jobs.lock().unwrap().get(&id) {
            Some((job, token)) if !job.status.is_finished() => {
                token.cancel();
                true
            }
            _ => false,
        }
    }

    pub fn cancel_all(&self) {
        for (job, token) in self.inner.jobs.lock().unwrap().values() {
            if !job.status.is_finished() {
                token.cancel();
            }
        }
    }

    pub fn list(&self) -> Vec<Job> {
        self.inner.jobs.lock().unwrap().values().map(|(j, _)| j.clone()).collect()
    }

    #[allow(dead_code)] // used by tests; commands will use it later
    pub fn get(&self, id: Uuid) -> Option<Job> {
        self.inner.jobs.lock().unwrap().get(&id).map(|(j, _)| j.clone())
    }
}

async fn run_job(inner: Arc<Inner>, job: Job, token: CancellationToken, runner: Runner) {
    let id = job.id;
    // `biased`: a cancel always wins over a slot or a result that is ready at the same moment
    // (tokio::select! otherwise picks at random, and a cancelled job could end as "Done").
    let _permit = tokio::select! {
        biased;
        _ = token.cancelled() => return inner.set_status(id, JobStatus::Cancelled),
        p = inner.permits.clone().acquire_owned() => p.expect("semaphore never closed"),
    };
    inner.set_status(id, JobStatus::Running { progress: 0.0 });
    let ctx = JobCtx { job, cancel: token.clone(), inner: inner.clone() };
    let status = tokio::select! {
        biased;
        _ = token.cancelled() => JobStatus::Cancelled,
        r = runner(ctx) => match r {
            Ok(outputs) => JobStatus::Done { outputs },
            Err(e) => JobStatus::Failed { error: e.to_string() },
        },
    };
    inner.set_status(id, status);
}

#[cfg(test)]
mod tests;
