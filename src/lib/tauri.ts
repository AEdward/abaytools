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
  /** Why recording is unavailable (e.g. Linux Wayland). */
  reason?: string | null;
  microphones: string[];
  windows: string[];
  cameras: string[];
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
  cursorRing?: boolean;
  camera?: string | null;
}
export interface Timeline {
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  thumbnails: string[];
  peaks: number[];
}

/** Quick capture. Mirrors Rust `commands::capture`. */
export type CaptureMode =
  "image" | "text" | "color" | "record" | "gif" | "pick" | "scroll";
export interface CaptureMonitor {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  image: string;
  windows: Array<{
    title: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
}
export type CapturePreview =
  | { kind: "image"; path: string; width: number; height: number }
  | { kind: "text"; text: string }
  | { kind: "color"; hex: string }
  | { kind: "video"; path: string }
  | { kind: "error"; message: string; upgrade: boolean }
  | { kind: "notice"; message: string; action: "shortcuts" | null };
/** App-wide preferences the backend enforces (can only lower the license limits). */
export interface AppPrefs {
  parallelJobs: number | null;
  hardwareEncoding: boolean;
}
/** Where the main window should go when it opens (tray, corner preview). */
export interface AppIntent {
  route: string;
  edit: string | null;
}
export interface Shortcuts {
  image: string;
  text: string;
  record: string;
  color: string;
}
export interface CaptureSettings {
  shortcuts: Shortcuts;
  delay: number;
  screenshotDir: string | null;
  ocrLanguages: Array<"eng" | "amh">;
  autostartInitialized: boolean;
}

export const inTauri = () => isTauri();

/** AI models downloaded on first use (Rust `engines::models::ModelId`). */
export type ModelId = "speechStandard" | "speechBetter" | "background" | "faces" | "upscale" | "assistant";

export const api = {
  enqueueJobs: (
    tool: ToolId,
    inputs: string[],
    options: unknown,
    outputDir: string,
  ) => invoke<string[]>("enqueue_jobs", { tool, inputs, options, outputDir }),
  cancelJob: (id: string) => invoke<boolean>("cancel_job", { id }),
  cancelAll: () => invoke<void>("cancel_all"),
  listJobs: () => invoke<Job[]>("list_jobs"),
  expandInputs: (paths: string[], recursive: boolean) =>
    invoke<string[]>("expand_inputs", { paths, recursive }),
  defaultOutputDir: () => invoke<string>("default_output_dir"),
  probeMedia: (path: string) => invoke<MediaInfo>("probe_media", { path }),
  detectLibreoffice: (custom: string | null) =>
    invoke<string | null>("detect_libreoffice", { custom }),
  installLibreoffice: () => invoke<string | null>("install_libreoffice"),
  dailyLeft: (tool: import("@/tools/registry").ToolId) => invoke<number | null>("daily_left", { tool }),
  modelStatus: () => invoke<{ id: ModelId; bytes: number; installed: boolean }[]>("model_status"),
  downloadModel: (id: ModelId) => invoke<void>("download_model", { id }),
  cancelModelDownload: () => invoke<void>("cancel_model_download"),
  removeModel: (id: ModelId) => invoke<void>("remove_model", { id }),
  /** Saved crashes: sent when `send` (the user's opt-in), deleted either way. */
  flushCrashReports: (send: boolean) => invoke<number>("flush_crash_reports", { send }),
  sendErrorReport: (message: string) => invoke<void>("send_error_report", { message }),
  pdfFormFields: (path: string) => invoke<import("@/tools/pdf/options").FormField[]>("pdf_form_fields", { path }),
  pickSoffice: async (): Promise<string | null> => {
    const r = await open({ directory: false, multiple: false });
    return typeof r === "string" ? r : null;
  },
  pdfThumbnails: (path: string, width: number) =>
    invoke<string[]>("pdf_thumbnails", { path, width }),
  fileSize: (path: string) => invoke<number>("file_size", { path }),
  licenseInfo: () => invoke<LicenseInfo>("license_info"),
  activateLicense: (key: string) =>
    invoke<LicenseInfo>("activate_license", { key }),
  deactivateLicense: () => invoke<LicenseInfo>("deactivate_license"),
  signIn: (email: string, password: string) =>
    invoke<LicenseInfo>("sign_in", { email, password }),
  refreshLicense: () => invoke<LicenseInfo>("refresh_license"),
  recorderSources: () => invoke<RecorderSources>("recorder_sources"),
  recorderStart: (options: RecordOptions, outputDir: string) =>
    invoke<void>("recorder_start", { options, outputDir }),
  recorderPause: () => invoke<void>("recorder_pause"),
  recorderResume: () => invoke<void>("recorder_resume"),
  recorderStop: () => invoke<string>("recorder_stop"),
  recorderTimeline: (path: string) =>
    invoke<Timeline>("recorder_timeline", { path }),
  captureStart: (mode: CaptureMode) => invoke<void>("capture_start", { mode }),
  captureInfo: (index: number) =>
    invoke<[CaptureMode, CaptureMonitor]>("capture_info", { index }),
  captureFinish: (
    index: number,
    rect: { x: number; y: number; width: number; height: number },
  ) => invoke<void>("capture_finish", { index, rect }),
  captureCancel: () => invoke<void>("capture_cancel"),
  previewInfo: () => invoke<CapturePreview | null>("preview_info"),
  previewAction: (action: "copy" | "delete" | "close" | "edit" | "open") =>
    invoke<void>("preview_action", { action }),
  saveAnnotated: (original: string, pngBase64: string) =>
    invoke<string>("save_annotated", { original, pngBase64 }),
  imageDataUrl: (path: string) => invoke<string>("image_data_url", { path }),
  snippingToolOwnsPrtscn: () => invoke<boolean>("snipping_tool_owns_prtscn"),
  openPrtscnSettings: () => invoke<void>("open_prtscn_settings"),
  captureSettings: () => invoke<[CaptureSettings, string]>("capture_settings"),
  setCaptureSettings: (settings: CaptureSettings) =>
    invoke<Array<[string, boolean]>>("set_capture_settings", { settings }),
  autostartEnabled: () => invoke<boolean>("autostart_enabled"),
  setAutostart: (enabled: boolean) =>
    invoke<boolean>("set_autostart", { enabled }),
  appPrefs: () => invoke<AppPrefs>("app_prefs"),
  setAppPrefs: (prefs: AppPrefs) =>
    invoke<AppPrefs>("set_app_prefs", { prefs }),
  takeIntent: () => invoke<AppIntent | null>("take_intent"),
  captureShortcuts: () => invoke<Array<[string, boolean]>>("capture_shortcuts"),
  estimateCompress: (path: string, options: unknown) =>
    invoke<CompressPlan>("estimate_compress", { path, options }),

  pickFiles: async (): Promise<string[]> => {
    const r = await open({ multiple: true, directory: false });
    return r ? (Array.isArray(r) ? r : [r]) : [];
  },
  pickImage: async (): Promise<string | null> => {
    const r = await open({ directory: false, multiple: false, filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }] });
    return typeof r === "string" ? r : null;
  },
  pickSubtitles: async (): Promise<string | null> => {
    const r = await open({
      directory: false,
      multiple: false,
      filters: [
        { name: "Subtitles", extensions: ["srt", "ass", "ssa", "vtt"] },
      ],
    });
    return typeof r === "string" ? r : null;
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
  const un1 = await listen<{ id: string; progress: number }>(
    "job://progress",
    (e) => handlers.progress(e.payload.id, e.payload.progress),
  );
  const un2 = await listen<{ id: string; status: JobStatus }>(
    "job://status",
    (e) => handlers.status(e.payload.id, e.payload.status),
  );
  return () => {
    un1();
    un2();
  };
}
