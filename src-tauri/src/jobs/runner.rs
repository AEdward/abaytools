//! Runners: the per-tool work functions. Real engines arrive phase by phase;
//! tools without one yet use the demo runner.

use super::{JobCtx, Runner, ToolId};
use crate::engines::image::{convert_job, ImageOptions};
use crate::error::AppError;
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

/// Image Converter: CPU-bound, so it runs on the blocking pool.
pub fn image_runner() -> Runner {
    Arc::new(|ctx: JobCtx| {
        Box::pin(async move {
            let opts = ImageOptions::from_json(&ctx.job.options)?;
            tauri::async_runtime::spawn_blocking(move || {
                convert_job(&ctx.job.inputs, &ctx.job.output_dir, &opts, &|p| ctx.progress(p), &|| ctx.cancel.is_cancelled())
            })
            .await
            .map_err(|e| AppError::Other(format!("worker crashed: {e}")))?
        })
    })
}

pub fn runner_for(tool: ToolId) -> Runner {
    match tool {
        ToolId::Image => image_runner(),
        // Replaced by real engines in phases 3-8.
        ToolId::Video | ToolId::Docs | ToolId::Pdf | ToolId::Compress | ToolId::Recorder => {
            demo_runner(Duration::from_millis(250))
        }
    }
}
