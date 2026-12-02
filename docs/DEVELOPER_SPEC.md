# Abay Tools — Developer Specification (v1.0)

> Product name: **Abay Tools**. Standalone apps are named "Abay <Tool>" (e.g. Abay PDF Toolkit). Keep the name configurable in `brand.ts`.
> Target platforms: **Windows 10/11 (x64)**, **macOS 12+ (Intel + Apple Silicon)**. Linux optional later.

---

## 1. Product overview

A desktop suite of six tools, sold from our own website:

| ID | Tool | Summary |
|---|---|---|
| `video` | Video Converter | Convert video/audio between formats, extract audio |
| `image` | Image Converter | Convert, resize, compress images in batch |
| `docs` | Document Converter | DOCX/ODT/MD/HTML/EPUB/TXT ↔ each other, and to PDF |
| `pdf` | PDF Toolkit | Merge, split, compress, rotate, reorder, PDF↔images, OCR, protect, sign |
| `compress` | Video Compressor | Shrink videos to a target size or quality preset |
| `recorder` | Screen Recorder + Editor | Record screen/window/region + mic/system audio, trim/cut/export |

### Pricing (enforced via license, not in app code)
- Free: every tool usable with limits (see §7.3).
- **Single tool**: $9.99/month → license `products: ["<tool_id>"]`.
- **All-in-One (Abay Tools)**: $19.99/month or yearly → `products: ["*"]`.
- **Lifetime**: one-time → `products: ["*"]`, `expires_at: null`.

### Distribution
- Downloaded from our website (installers `.exe`/`.msi` and `.dmg`).
- The website and license server (Laravel) are a **separate repo**. In this repo we build only the client and a **mock license server** for development.

---

## 2. Tech stack

| Layer | Choice |
|---|---|
| Shell | Tauri 2 |
| Backend | Rust (stable), `tokio`, `serde`, `thiserror`, `tracing` |
| Frontend | React 18, TypeScript (strict), Vite, Tailwind, shadcn/ui, Zustand (state), TanStack Query (API calls) |
| Media engine | FFmpeg + FFprobe (LGPL static builds), as sidecars |
| Images | Rust `image` crate (+ `webp`, `ravif` for AVIF); HEIC via ffmpeg or `libheif` |
| Documents | Pandoc sidecar; LibreOffice **detected if installed** (not bundled) for DOCX/XLSX/PPTX→PDF fidelity |
| PDF | `qpdf` sidecar (merge/split/rotate/encrypt), `pdfium-render` crate (render pages to images, page thumbnails), Ghostscript **not** bundled (AGPL); compress via qpdf + image re-encode |
| OCR | Tesseract sidecar with `eng` + `amh` traineddata |
| Screen capture | Windows: `windows-capture` crate (Graphics Capture API) or ffmpeg `gdigrab`/`ddagrab`; macOS: ScreenCaptureKit via `screencapturekit` crate. Encode with ffmpeg. |
| Licensing crypto | Ed25519 (`ed25519-dalek`) |
| Secure storage | `keyring` crate (Windows Credential Manager / macOS Keychain) |
| Device ID | `machine-uid` crate, SHA-256 hashed with app salt |
| Updates | `tauri-plugin-updater` |
| Tests | `cargo test`, Vitest + React Testing Library, Playwright (optional, later) |

### Licensing notes for bundled engines
- Use **LGPL** FFmpeg builds (no `--enable-gpl`, no x264/x265). Use OpenH264 or platform encoders (`h264_mf` on Windows, `h264_videotoolbox` on macOS) for H.264.
- Run engines as **separate processes** (sidecars), never linked.
- Include `THIRD_PARTY_LICENSES.md` listing every bundled binary and its license.

---

## 3. Repository layout

```
abay-tools/
├── CLAUDE.md
├── docs/
│   ├── DEVELOPER_SPEC.md        # this file
│   ├── DECISIONS.md             # log of decisions not covered here
│   └── THIRD_PARTY_LICENSES.md
├── scripts/
│   ├── fetch-binaries.mjs       # downloads engine binaries per platform into src-tauri/binaries
│   └── build-flavor.mjs         # builds a standalone tool flavor
├── mock-license-server/         # tiny Node/Express server mimicking the Laravel API
├── src/                         # React frontend
│   ├── main.tsx, App.tsx
│   ├── config/
│   │   ├── brand.ts             # name, colors, URLs (single source)
│   │   └── flavor.ts            # which tools this build includes
│   ├── tools/
│   │   ├── registry.ts          # list of tools, icons, routes, enabled flag
│   │   ├── video/  image/  docs/  pdf/  compress/  recorder/
│   │   │   ├── index.tsx        # tool screen
│   │   │   ├── options.tsx      # settings panel
│   │   │   └── presets.ts
│   ├── components/              # DropZone, FileList, JobRow, ProgressBar, FormatPicker,
│   │                            # OutputFolderPicker, UpgradeBanner, LockedBadge
│   ├── license/                 # ActivateDialog, useLicense hook, limits.ts
│   ├── store/                   # zustand stores: jobs, settings, license
│   ├── lib/tauri.ts             # typed wrappers around invoke() and events
│   └── i18n/en.json
└── src-tauri/
    ├── tauri.conf.json
    ├── capabilities/            # Tauri 2 permission files
    ├── binaries/                # sidecars named <name>-<target-triple>[.exe]
    └── src/
        ├── main.rs, lib.rs
        ├── commands/            # #[tauri::command] fns grouped by tool
        ├── jobs/
        │   ├── mod.rs           # JobQueue, Job, JobStatus, events
        │   └── runner.rs        # spawns sidecars, parses progress, cancellation
        ├── engines/
        │   ├── ffmpeg.rs        # arg builders + progress parser
        │   ├── ffprobe.rs       # media info
        │   ├── image.rs
        │   ├── pandoc.rs
        │   ├── libreoffice.rs   # detection + headless convert
        │   ├── qpdf.rs
        │   ├── pdfium.rs
        │   └── tesseract.rs
        ├── recorder/
        │   ├── mod.rs
        │   ├── windows.rs
        │   └── macos.rs
        ├── license/
        │   ├── mod.rs           # LicenseState, verify, limits
        │   ├── device.rs
        │   └── api.rs           # activate/validate/deactivate HTTP calls
        ├── fs_utils.rs          # safe output naming, path validation
        └── error.rs
```

---

## 4. Architecture

### 4.1 Core idea
Every tool = **inputs + options → jobs → engine → outputs**. All tools share:
- `DropZone` + `FileList` UI
- The Rust **JobQueue**
- Output folder + naming rules
- License checks

### 4.2 Job system (Rust)

```rust
pub struct Job {
    pub id: Uuid,
    pub tool: ToolId,              // Video | Image | Docs | Pdf | Compress | Recorder
    pub inputs: Vec<PathBuf>,
    pub output_dir: PathBuf,
    pub options: serde_json::Value, // tool-specific, validated per tool
    pub status: JobStatus,          // Queued | Running{progress: f32} | Done{outputs} | Failed{error} | Cancelled
}
```

- Queue runs up to `max_parallel` jobs (free: 1, paid: `num_cpus / 2`, min 1, max 4).
- Each job emits Tauri events:
  - `job://progress` `{ id, progress: 0..1, eta_secs?, speed? }`
  - `job://status` `{ id, status, outputs?, error? }`
- Commands: `enqueue_jobs(tool, inputs, options, output_dir) -> Vec<JobId>`, `cancel_job(id)`, `cancel_all()`, `list_jobs()`.
- Cancellation kills the child process and deletes partial output.
- FFmpeg progress: run with `-progress pipe:1 -nostats`, parse `out_time_us` against duration from ffprobe.

### 4.3 Engine wrappers
Each engine module exposes **pure argument builders** (unit-testable) and a `run()` that uses the sidecar:

```rust
pub fn build_convert_args(input: &Path, output: &Path, opts: &VideoOptions) -> Vec<String>;
```

Rules:
- Arguments as `Vec<String>`; never a shell string.
- Always pass `-y` only to a temp output path; rename to final name on success.
- Timeouts for non-ffmpeg engines (default 10 min).

### 4.4 Output naming
- Default output folder: user setting, default `~/Documents/Abay Tools Output` (or "same as source").
- Name: `<stem>.<newext>`; if exists → `<stem> (1).<newext>`, `(2)`, ...
- Never overwrite the source file.

### 4.5 Frontend ↔ backend
- All `invoke()` calls go through `src/lib/tauri.ts` with typed functions.
- Job state lives in a zustand store, updated from events.
- Use Tauri 2 capabilities to allow only the sidecars and commands we use.

---

## 5. Build flavors (Abay Tools vs standalone)

`src/config/flavor.ts` and an env var `ABAY_FLAVOR` decide which tools are included:

| Flavor | Tools | App name | Bundled binaries |
|---|---|---|---|
| `suite` (default) | all | Abay Tools | all |
| `video` | video | Abay Video Converter | ffmpeg, ffprobe |
| `image` | image | Abay Image Converter | none (+ffmpeg for HEIC) |
| `docs` | docs | Abay Document Converter | pandoc |
| `pdf` | pdf | Abay PDF Toolkit | qpdf, pdfium, tesseract |
| `compress` | compress | Abay Video Compressor | ffmpeg, ffprobe |
| `recorder` | recorder | Abay Screen Recorder | ffmpeg |

- `scripts/build-flavor.mjs <flavor>` writes a generated `tauri.<flavor>.conf.json` (name, identifier `com.abaytools.<flavor>`, icon, sidecar list) and runs `tauri build --config`.
- In a single-tool flavor, hide the sidebar and show the tool full-window; add a menu item "Get all tools → Abay Tools" linking to the website.
- **One license works in every flavor.** The All-in-One subscription unlocks every tool, in the full app and in every standalone app (amended 2026-12-02: no single-tool licenses).

---

## 6. Tool specifications

Common to all tools: drag & drop files or folders (recursive option), file list with remove/clear, output folder picker, "Open output folder" after completion, per-file status and error messages.

### 6.1 Image Converter (`image`) — Phase 2
- Input: JPG, PNG, WebP, AVIF, GIF (first frame), BMP, TIFF, HEIC, ICO.
- Output: JPG, PNG, WebP, AVIF, BMP, TIFF, ICO, PDF (one image per page or one PDF per image).
- Options: quality (1–100), resize (none / % / max width-height / exact with fit modes), strip metadata, keep EXIF orientation, background color for transparency → JPG.
- Presets: "Web optimized (WebP 80)", "Email (max 1600px JPG 80)", "Print (TIFF)".

### 6.2 Video Converter (`video`) — Phase 3
- Input: anything ffprobe reads.
- Output video: MP4 (H.264/AAC), MKV, MOV, WebM (VP9/Opus), AVI, GIF.
- Output audio: MP3, AAC/M4A, WAV, FLAC, OGG, OPUS.
- Options: resolution (keep/1080p/720p/480p), fps, bitrate or quality (CRF-like), audio bitrate, trim (start/end), remove audio, extract audio only.
- Show media info from ffprobe (duration, resolution, codecs, size).
- Use hardware encoders when available (`h264_videotoolbox`, `h264_mf`/`h264_qsv`/`h264_nvenc`), falling back to software.

### 6.3 Video Compressor (`compress`) — Phase 4
- Modes:
  1. **Target size**: e.g. 25 MB, 50 MB, 100 MB, custom → two-pass bitrate calculation from duration.
  2. **Quality preset**: High / Balanced / Small.
  3. **Platform preset**: Telegram, WhatsApp (≤16 MB-ish), Email (≤25 MB), YouTube upload, Instagram.
- Options: max resolution, fps cap, audio bitrate.
- Show estimated output size before starting, and actual size + % saved after.

### 6.4 Document Converter (`docs`) — Phase 5
- Pandoc conversions: DOCX, ODT, MD, HTML, EPUB, RTF, TXT ↔ each other.
- To PDF:
  - If LibreOffice is installed → use `soffice --headless --convert-to pdf` (best fidelity, supports XLSX/PPTX too).
  - Otherwise → Pandoc → HTML → PDF via the app's webview print, or show a dialog offering to install LibreOffice.
- Detect LibreOffice in standard paths on Windows/macOS; allow custom path in settings.

### 6.5 PDF Toolkit (`pdf`) — Phase 6
Sub-tools shown as cards:
1. Merge (drag to reorder)
2. Split (every page / ranges / every N pages)
3. Compress (re-encode images at chosen DPI/quality, then qpdf optimize)
4. Rotate / reorder / delete pages (page thumbnail grid via pdfium)
5. PDF → images (PNG/JPG, DPI)
6. Images → PDF
7. Protect / unlock (password, via qpdf)
8. OCR (Tesseract, English + Amharic) → searchable PDF
9. Sign (place a drawn/uploaded signature image) — later sub-phase
10. Watermark text/image — later sub-phase

### 6.6 Screen Recorder + Editor (`recorder`) — Phase 7
Recording:
- Sources: full screen (choose monitor), window, region.
- Audio: microphone, system audio (macOS via ScreenCaptureKit; Windows via WASAPI loopback), both.
- Webcam overlay (optional, later).
- Countdown, pause/resume, hotkeys (start/stop, pause), cursor highlight toggle.
- Output: MP4 (H.264/AAC), fps 30/60.
- macOS: request Screen Recording + Microphone permissions with clear guidance screens.

Editor (simple, not a full NLE):
- Timeline with video thumbnails + audio waveform.
- Trim start/end, cut out sections, split, delete segments.
- Speed change per segment (0.5×–2×), mute segment.
- Text overlay / title card (later).
- Export via ffmpeg filter graph (concat + trim), with quality presets.
- Free mode: watermark on export.

---

## 7. Licensing (client side)

### 7.1 License data (signed by server)
```json
{
  "license": "{\"app\":\"allinone\",\"key\":\"ABAY-8F3K-Q9XZ-2M7P\",\"plan\":\"1y\",\"products\":[\"*\"],\"expires_at\":\"2027-11-30T00:00:00Z\",\"device_id\":\"<hash>\",\"issued_at\":\"2026-11-30T10:00:00Z\",\"validate_after\":\"2026-12-07T10:00:00Z\"}",
  "signature": "<base64 ed25519 signature of the license string>"
}
```
- `app` = which abaytools.com product the key is for (`allinone` for this app); other values are rejected.
- **One subscription unlocks every tool** (amended 2026-12-02). Plans: `1m`, `3m`, `6m`, `1y`; `products` is always `["*"]`.
- App embeds the **public key** only (`src-tauri/src/license/public_key.rs`).
- Verify: signature valid, `device_id` matches this machine, not expired.

### 7.2 Flows
- **Activate**: user enters key → `POST {API}/api/activate {key, device_id, device_name, app_version, flavor}` → store signed license in keyring.
- **Validate**: on startup, if `now > validate_after`, call `POST /api/validate` in the background. Offline grace: subscriptions **14 days** past `validate_after`; lifetime never needs validation.
- **Sign in** (amended 2026-12-02): user enters the abaytools.com email + password → `POST {API}/api/login {email, password, device_id, device_name, app_version, flavor}` → same signed license as activate (password never stored). Errors: `invalid_credentials`, `no_subscription`, plus the activate errors.
- **Renew**: same key, later `expires_at`. Before the end, time is added to the current end date; after it, it counts from the payment date. The app re-validates at startup when the license is ended or due, and via "Check my subscription". `/api/validate` answers `expired` while not renewed.
- **Deactivate**: Settings → "Deactivate this device" → `POST /api/deactivate`, clear keyring.
- Errors to handle: invalid key, device limit reached (show "manage devices on website" link), expired, revoked.
- API base URL in `brand.ts`; dev points to `mock-license-server` at `http://localhost:8787`.

### 7.3 Free-mode limits (`src-tauri/src/license/mod.rs`, mirrored in `src/license/limits.ts`)
| Limit | Free | Paid |
|---|---|---|
| Files per batch | 3 | unlimited |
| Max input size | 200 MB | unlimited |
| Parallel jobs | 1 | up to 4 |
| Recorder length | 5 min | unlimited |
| Watermark (recorder export, compressor output) | yes | no |
| PDF OCR pages | 3 per run | unlimited |
| Advanced presets / hardware encoding | no | yes |

- Limits are enforced **in Rust** (authoritative); the UI also shows them and an `UpgradeBanner`.
- `LicenseState::is_unlocked(tool_id)` → true if products contains `"*"` or `tool_id` and license valid.

### 7.4 Mock license server
`mock-license-server/` (Node + Express, ~100 lines): generates an Ed25519 keypair on first run (writes public key for the app), accepts test keys `TEST-1M`, `TEST-3M`, `TEST-6M`, `TEST-1Y`, `TEST-EXPIRED`, `TEST-REVOKED`, enforces 2 devices. Must match the endpoint shapes above exactly; the real Laravel server will implement the same contract.

---

## 8. UI / UX

- Layout: left sidebar with tool icons + names (hidden in single-tool flavor); main area with DropZone → file list → options panel (right side or collapsible) → big primary "Convert"/"Compress"/"Export" button.
- Top bar: app name, license status chip ("Free" / "Abay Tools – active"), Settings.
- Settings: output folder, theme (light/dark/system), language, parallel jobs, LibreOffice path, hardware encoding toggle, license section.
- Locked feature → small lock icon + tooltip + "Upgrade" opens website pricing in browser.
- Empty states and friendly error messages (no raw stderr; keep raw log behind "Details").
- Accessible: keyboard navigation, focus states, sufficient contrast.
- Design tokens in `tailwind.config` from `brand.ts` so rebranding is one change.

---

## 9. Security & privacy
- All processing is **local**. Files are never uploaded. Only license calls hit the network.
- Validate paths: inputs must exist and be files; outputs restricted to chosen folder.
- Tauri capabilities: least privilege; only listed sidecars; shell `open` limited to our website domain.
- Sign license HTTP calls over HTTPS only (dev exception for localhost).
- No telemetry in v1 (optional opt-in crash reports later).

---

## 10. Build, signing & release
- `scripts/fetch-binaries.mjs` downloads pinned versions of ffmpeg/ffprobe/pandoc/qpdf/tesseract for `x86_64-pc-windows-msvc`, `x86_64-apple-darwin`, `aarch64-apple-darwin`, verifies SHA-256, places them as `binaries/<name>-<triple>`.
- GitHub Actions workflow `.github/workflows/release.yml`:
  - Matrix: `windows-latest`, `macos-latest` (universal or two arch builds).
  - Steps: fetch binaries → `npm ci` → `tauri build` (each flavor in a later job matrix).
  - Windows: Authenticode signing (cert in secrets).
  - macOS: codesign with Developer ID + notarize (`APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` secrets).
  - Generate updater signatures + `latest.json`; upload artifacts to release storage.
- Versioning: SemVer; changelog in `CHANGELOG.md`.

---

## 11. Build phases (do in order)

| Phase | Deliverable | Done when |
|---|---|---|
| 0 | Project scaffold: Tauri 2 + React + TS + Tailwind + shadcn, lint/test setup, `brand.ts`, `flavor.ts`, tool registry with 6 placeholder screens | `npm run tauri dev` opens app with sidebar and 6 empty tools; lint/typecheck pass |
| 1 | Shared core: DropZone, FileList, output folder picker, Rust JobQueue + events + cancellation, safe output naming, settings store | A dummy job (sleep with fake progress) runs from UI with live progress and cancel |
| 2 | **Image Converter** complete | Batch convert 20 mixed images to WebP/JPG with resize; tests for option→operation mapping |
| 3 | `fetch-binaries` script + ffmpeg/ffprobe sidecars + **Video Converter** | MP4→MP3, MKV→MP4, trim works with accurate progress; arg-builder unit tests |
| 4 | **Video Compressor** (target size, presets) | 300 MB video → "under 50 MB" lands within ±5% of target |
| 5 | **Document Converter** (Pandoc + LibreOffice detection) | DOCX→PDF, MD→DOCX, HTML→EPUB work; clear message if LibreOffice missing |
| 6 | **PDF Toolkit** sub-tools 1–8 | Each sub-tool works on sample PDFs; Amharic OCR produces searchable text |
| 7 | Licensing: mock server, activation dialog, keyring storage, validation, free limits enforced in all tools | Test keys behave correctly; limits enforced in Rust; offline grace works |
| 8 | **Screen Recorder** (record + basic editor) on Windows and macOS | Record 2 min with mic + system audio, trim, cut a segment, export MP4 |
| 9 | Build flavors + `build-flavor.mjs` | `compressor` and `pdf` standalone builds produce correctly named, smaller installers |
| 10 | CI release workflow, signing/notarization placeholders, auto-updater, `THIRD_PARTY_LICENSES.md` | Tagging `v0.1.0` produces Windows + macOS installers in CI |
| 11 | Polish: i18n (Amharic), dark mode, onboarding, error UX | — |

Each phase: write code → tests → run `lint`, `typecheck`, `cargo clippy`, `cargo test` → commit with message `phase N: <summary>`.

---

## 12. Testing
- **Rust unit tests**: every arg builder, output naming, license verification (valid / bad signature / wrong device / expired / grace period), free-limit checks.
- **Integration tests** (behind `--features integration`): run real sidecars on small fixtures in `src-tauri/tests/fixtures/` (tiny MP4, WAV, PNG, DOCX, PDF).
- **Frontend**: Vitest for stores and limits; RTL for DropZone/FileList/ActivateDialog.
- Manual QA checklist per release in `docs/QA_CHECKLIST.md` (create in phase 10).

---

## 13. Out of scope for v1
- Cloud conversion, accounts inside the app (beyond license key), mobile apps, Linux packaging, AI features (upscaling, background removal, transcription) — candidates for v2.

---

## 14. Open decisions (owner: product)
- Product name decided: **Abay Tools**. Still open: logo, colors, domain.
- Exact free-limit numbers (above are defaults).
- Device limit per license (default 2; suite yearly/lifetime maybe 3).
- Ethiopian pricing in Birr and payment flow (handled by the Laravel website).
