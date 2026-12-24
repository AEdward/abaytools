//! Runners: the per-tool work functions. Each carries the license limits for its batch.

use super::{JobCtx, Runner, ToolId};
use crate::engines::compress::{self, CompressOptions};
use crate::engines::docs::{self, DocOptions};
use crate::engines::pdf;
use crate::engines::recorder::{self, ExportOptions};
use crate::engines::qpdf::PdfOptions;
use crate::engines::ffmpeg::VideoOptions;
use crate::engines::image::{convert_job, ImageOptions};
use crate::engines::video;
use crate::error::AppError;
use crate::license::Limits;
use std::sync::Arc;
#[cfg(test)]
use std::time::Duration;

/// Fake work for queue tests: 20 steps of `step` each, reporting progress. Produces no files.
#[cfg(test)]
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

/// Video Converter: async; ffmpeg does the work in its own process.
pub fn video_runner(limits: Limits) -> Runner {
    Arc::new(move |ctx: JobCtx| {
        let limits = limits.clone();
        Box::pin(async move {
            let opts = VideoOptions::from_json(&ctx.job.options)?;
            if opts.merge {
                return video::merge(&ctx.job.inputs, &ctx.job.output_dir, &opts, &limits, &|p| ctx.progress(p)).await;
            }
            let input = ctx.job.inputs.first().ok_or_else(|| AppError::Other("no input".into()))?;
            video::convert(input, &ctx.job.output_dir, &opts, &limits, &|p| ctx.progress(p)).await
        })
    })
}

/// Video Compressor: async, ffmpeg in its own process.
pub fn compress_runner(limits: Limits) -> Runner {
    Arc::new(move |ctx: JobCtx| {
        let limits = limits.clone();
        Box::pin(async move {
            let opts = CompressOptions::from_json(&ctx.job.options)?;
            let input = ctx.job.inputs.first().ok_or_else(|| AppError::Other("no input".into()))?;
            compress::compress(input, &ctx.job.output_dir, &opts, &limits, &|p| ctx.progress(p)).await
        })
    })
}

/// Document Converter: Pandoc / LibreOffice in their own processes.
pub fn docs_runner() -> Runner {
    Arc::new(|ctx: JobCtx| {
        Box::pin(async move {
            let opts = DocOptions::from_json(&ctx.job.options)?;
            let input = ctx.job.inputs.first().ok_or_else(|| AppError::Other("no input".into()))?;
            docs::convert(input, &ctx.job.output_dir, &opts, &|p| ctx.progress(p)).await
        })
    })
}

/// PDF Toolkit: qpdf in its own process, PDFium/image work on the blocking pool.
pub fn pdf_runner(limits: Limits) -> Runner {
    Arc::new(move |ctx: JobCtx| {
        let limits = limits.clone();
        Box::pin(async move {
            let opts = PdfOptions::from_json(&ctx.job.options)?;
            let cancel = ctx.cancel.clone();
            pdf::run(&ctx.job.inputs, &ctx.job.output_dir, &opts, &limits, &|p| ctx.progress(p), move || cancel.is_cancelled()).await
        })
    })
}

/// The runner for `tool`, carrying the license limits that apply to this batch.
/// Screen Recorder editor export.
pub fn recorder_runner(limits: Limits) -> Runner {
    Arc::new(move |ctx: JobCtx| {
        let limits = limits.clone();
        Box::pin(async move {
            let opts = ExportOptions::from_json(&ctx.job.options)?;
            let input = ctx.job.inputs.first().ok_or_else(|| AppError::Other("no input".into()))?;
            recorder::export(input, &ctx.job.output_dir, &opts, &limits, &|p| ctx.progress(p)).await
        })
    })
}

/// Audio Converter: ffmpeg in its own process, one file per job.
pub fn audio_runner() -> Runner {
    Arc::new(|ctx: JobCtx| {
        Box::pin(async move {
            let opts = crate::engines::audio::AudioOptions::from_json(&ctx.job.options)?;
            let input = ctx.job.inputs.first().ok_or_else(|| AppError::Other("no input".into()))?;
            crate::engines::audio::convert(input, &ctx.job.output_dir, &opts, &|p| ctx.progress(p)).await
        })
    })
}

pub fn runner_for(tool: ToolId, limits: Limits) -> Runner {
    match tool {
        ToolId::Image => image_runner(),
        ToolId::Video => video_runner(limits),
        ToolId::Compress => compress_runner(limits),
        ToolId::Docs => docs_runner(),
        ToolId::Pdf => pdf_runner(limits),
        ToolId::Recorder => recorder_runner(limits),
        ToolId::Audio => audio_runner(),
        // Screenshots are not batch jobs (see commands::capture).
        ToolId::Screenshot => Arc::new(|_| Box::pin(async { Err(AppError::Other("screenshots are not batch jobs".into())) })),
    }
}
