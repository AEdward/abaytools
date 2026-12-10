use super::runner::demo_runner;
use super::*;
use std::time::Duration;

fn queue(max: usize) -> (JobQueue, Arc<Mutex<Vec<JobEvent>>>) {
    let events = Arc::new(Mutex::new(Vec::new()));
    let sink = events.clone();
    (JobQueue::new(max, Arc::new(move |e| sink.lock().unwrap().push(e))), events)
}

async fn wait_finished(q: &JobQueue, id: Uuid) -> JobStatus {
    for _ in 0..400 {
        let s = q.get(id).unwrap().status;
        if s.is_finished() {
            return s;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("job {id} did not finish");
}

fn enqueue(q: &JobQueue, n: usize, step_ms: u64) -> Vec<Uuid> {
    let inputs = (0..n).map(|i| PathBuf::from(format!("in{i}"))).collect();
    q.enqueue(ToolId::Image, inputs, PathBuf::from("out"), serde_json::json!({}), demo_runner(Duration::from_millis(step_ms)))
}

#[tokio::test]
async fn jobs_complete_with_progress_events() {
    let (q, events) = queue(2);
    let ids = enqueue(&q, 2, 1);
    for id in &ids {
        assert_eq!(wait_finished(&q, *id).await, JobStatus::Done { outputs: vec![] });
    }
    let ev = events.lock().unwrap();
    assert!(ev.iter().any(|e| matches!(e, JobEvent::Progress { progress, .. } if *progress == 1.0)));
}

#[tokio::test]
async fn max_parallel_one_runs_jobs_one_at_a_time() {
    let (q, _) = queue(1);
    // Either job may take the one slot first; what matters is that only one runs. Wait for it to
    // start (a fixed sleep was flaky on busy machines).
    let ids = enqueue(&q, 2, 500);
    let running = |q: &JobQueue| ids.iter().filter(|id| matches!(q.get(**id).unwrap().status, JobStatus::Running { .. })).count();
    for _ in 0..400 {
        if running(&q) > 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert_eq!(running(&q), 1, "exactly one job runs");
    assert_eq!(ids.iter().filter(|id| q.get(**id).unwrap().status == JobStatus::Queued).count(), 1, "the other waits");
    q.cancel_all();
}

#[tokio::test]
async fn cancel_running_and_queued_jobs() {
    let (q, _) = queue(1);
    let ids = enqueue(&q, 2, 500); // long steps: nothing can finish before the cancel
    tokio::time::sleep(Duration::from_millis(30)).await;
    assert!(q.cancel(ids[0]));
    assert!(q.cancel(ids[1]));
    assert_eq!(wait_finished(&q, ids[0]).await, JobStatus::Cancelled);
    assert_eq!(wait_finished(&q, ids[1]).await, JobStatus::Cancelled);
    assert!(!q.cancel(ids[0]), "finished job cannot be cancelled again");
}

#[tokio::test]
async fn runner_error_marks_job_failed() {
    let (q, _) = queue(1);
    let failing: Runner = Arc::new(|_ctx| Box::pin(async { Err(AppError::Other("boom".into())) }));
    let id = q.enqueue(ToolId::Pdf, vec!["x".into()], "out".into(), serde_json::json!({}), failing)[0];
    assert_eq!(wait_finished(&q, id).await, JobStatus::Failed { error: "boom".into() });
}

/// Paid licenses raise parallelism; deactivating lowers it again (spec §7.3).
#[tokio::test(flavor = "multi_thread")]
async fn max_parallel_follows_the_license() {
    let (q, _) = queue(1);
    assert_eq!(q.max_parallel(), 1);
    q.set_max_parallel(4);
    assert_eq!(q.max_parallel(), 4);
    q.set_max_parallel(0);
    assert_eq!(q.max_parallel(), 1, "never below 1");
}
