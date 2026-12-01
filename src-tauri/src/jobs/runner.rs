//! Runners: the per-tool work functions. Real engines arrive phase by phase;
//! until then every tool uses the demo runner (spec §11, phase 1).

use super::{JobCtx, Runner, ToolId};
use std::sync::Arc;
use std::time::Duration;

/// Fake work: 20 steps of `step` each, reporting progress. Produces no files.
pub fn demo_runner(step: Duration) -> Runner {
    Arc::new(move |ctx: JobCtx| {
        Box::pin(async move {
            for i in 1..=20 {
                if ctx.cancel.is_cancelled() {
                    break;
                }
                tokio::time::sleep(step).await;
                ctx.progress(i as f32 / 20.0);
            }
            Ok(vec![])
        })
    })
}

pub fn runner_for(tool: ToolId) -> Runner {
    match tool {
        // Replaced by real engines in phases 2-8.
        ToolId::Video
        | ToolId::Image
        | ToolId::Docs
        | ToolId::Pdf
        | ToolId::Compress
        | ToolId::Recorder => demo_runner(Duration::from_millis(250)),
    }
}
