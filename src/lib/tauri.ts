// Typed wrappers around invoke() and events. All backend calls go through here.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import type { ToolId } from "@/tools/registry";
import type { LicenseInfo } from "@/license/limits";

export type JobStatus =
  | { state: "queued" }
  | { state: "running"; progress: number }
  | { state: "done"; outputs: string[] }
  | { state: "failed"; error: string }
  | { state: "cancelled" };

export interface Job {
  id: string;
  tool: ToolId;
  inputs: string[];
  outputDir: string;
  status: JobStatus;
}

export interface MediaInfo {
  duration?: number;
  size?: number;
  container: string;
  video?: { codec: string; width: number; height: number; fps?: number };
  audio?: { codec: string; channels: number; sampleRate: number };
}

/** Video Compressor estimate (Rust `CompressPlan`). */
export interface CompressPlan {
  width: number;
  height: number;
  fps?: number;
  videoKbps: number;
  audioKbps: number;
  estBytes: number;
  sourceBytes?: number;
  downscaled: boolean;
}

/** Screen Recorder. Mirrors Rust `commands::recorder`. */
export interface RecorderSources {
  supported: boolean;
  microphones: string[];
  windows: string[];
}
export type RecordSource =
  | { kind: "screen"; x: number; y: number; width: number; height: number }
  | { kind: "region"; x: number; y: number; width: number; height: number }
  | { kind: "window"; title: string };
export interface RecordOptions {
  source: RecordSource;
  fps: 30 | 60;
  cursor: boolean;
  mic: string | null;
  systemAudio: boolean;
}
export interface Timeline {
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  thumbnails: string[];
  peaks: number[];
}

export const inTauri = () => isTauri();

export const api = {
  enqueueJobs: (tool: ToolId, inputs: string[], options: unknown, outputDir: string) =>
    invoke<string[]>("enqueue_jobs", { tool, inputs, options, outputDir }),
  cancelJob: (id: string) => invoke<boolean>("cancel_job", { id }),
  cancelAll: () => invoke<void>("cancel_all"),
  listJobs: () => invoke<Job[]>("list_jobs"),
  expandInputs: (paths: string[], recursive: boolean) => invoke<string[]>("expand_inputs", { paths, recursive }),
  defaultOutputDir: () => invoke<string>("default_output_dir"),
  probeMedia: (path: string) => invoke<MediaInfo>("probe_media", { path }),
  detectLibreoffice: (custom: string | null) => invoke<string | null>("detect_libreoffice", { custom }),
  pickSoffice: async (): Promise<string | null> => {
    const r = await open({ directory: false, multiple: false });
    return typeof r === "string" ? r : null;
  },
  pdfThumbnails: (path: string, width: number) => invoke<string[]>("pdf_thumbnails", { path, width }),
  fileSize: (path: string) => invoke<number>("file_size", { path }),
  licenseInfo: () => invoke<LicenseInfo>("license_info"),
  activateLicense: (key: string) => invoke<LicenseInfo>("activate_license", { key }),
  deactivateLicense: () => invoke<LicenseInfo>("deactivate_license"),
  signIn: (email: string, password: string) => invoke<LicenseInfo>("sign_in", { email, password }),
  refreshLicense: () => invoke<LicenseInfo>("refresh_license"),
  recorderSources: () => invoke<RecorderSources>("recorder_sources"),
  recorderStart: (options: RecordOptions, outputDir: string) => invoke<void>("recorder_start", { options, outputDir }),
  recorderPause: () => invoke<void>("recorder_pause"),
  recorderResume: () => invoke<void>("recorder_resume"),
  recorderStop: () => invoke<string>("recorder_stop"),
  recorderTimeline: (path: string) => invoke<Timeline>("recorder_timeline", { path }),
  estimateCompress: (path: string, options: unknown) => invoke<CompressPlan>("estimate_compress", { path, options }),

  pickFiles: async (): Promise<string[]> => {
    const r = await open({ multiple: true, directory: false });
    return r ? (Array.isArray(r) ? r : [r]) : [];
  },
  pickFolder: async (): Promise<string | null> => {
    const r = await open({ directory: true, multiple: false });
    return typeof r === "string" ? r : null;
  },
};

export async function onJobEvents(handlers: {
  progress: (id: string, progress: number) => void;
  status: (id: string, status: JobStatus) => void;
}): Promise<UnlistenFn> {
  const un1 = await listen<{ id: string; progress: number }>("job://progress", (e) =>
    handlers.progress(e.payload.id, e.payload.progress),
  );
  const un2 = await listen<{ id: string; status: JobStatus }>("job://status", (e) =>
    handlers.status(e.payload.id, e.payload.status),
  );
  return () => {
    un1();
    un2();
  };
}
