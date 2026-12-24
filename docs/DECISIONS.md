# Decisions

Decisions not covered by DEVELOPER_SPEC.md.

- **2026-11-30: React 19 instead of 18.** `create-tauri-app` ships React 19. Nothing we need works differently.
- **2026-11-30: Tailwind v4.** Design tokens are CSS variables in `src/index.css` (`@theme`), not `tailwind.config`. `--primary` mirrors `brand.ts`.
- **2026-11-30: HashRouter** for tool routes. It works with Tauri's custom protocol without server rewrites.
- **2026-11-30: Small in-house `t()`** in `src/i18n/index.ts` instead of an i18n library for now. Swap later if plurals or number formatting are needed.
- **2026-11-30: Flavor chosen at build time** through the `ABAY_FLAVOR` env var, injected by Vite `define`.
- **2026-11-30: shadcn/ui** is configured (`components.json`, `cn()`), but components are added with `npx shadcn add <name>` only when a phase needs them.
- **2026-11-30: Tests import `vitest` explicitly** (no globals). On Windows, run npm scripts from `E:\...` (uppercase drive). A lowercase `e:\` cwd makes Vitest load two module copies, which breaks jest-dom matchers and suite lookup.
- **2026-12-01: One job per input file.** `enqueue_jobs` creates one job per input, so each file gets its own progress, cancel button and error. Multi-input tools (PDF merge, images→PDF) will pass a single job with several inputs when they arrive.
- **2026-12-01: Job event payloads.** `job://progress` = `{id, progress}`; `job://status` = `{id, status}`, where `status` is tagged by `state` (`queued|running|done|failed|cancelled`) and carries `outputs` or `error` inside.
- **2026-12-01: Cancellation = drop the runner future.** Engines must spawn child processes with `kill_on_drop(true)` and write to a temp path that is removed on drop, so cancelling kills the process and leaves no partial file.
- **2026-12-01: Parallel jobs fixed at 1 (free) until phase 7** wires `LicenseState`. Never hard-coded as paid.
- **2026-12-01: UI settings persist in localStorage** (zustand `persist`): output folder, recursive folders. The backend default output folder is used when none is chosen.
- **2026-12-01: Until each tool's engine lands, every tool runs the demo runner** (`jobs/runner.rs::runner_for`). The screen shows a "Preview" note so this isn't mistaken for real conversion.
- **2026-12-01: AVIF and HEIC *input* deferred to phase 3.** Decoding them needs native libraries (dav1d/libheif). The ffmpeg sidecar from phase 3 will decode them. AVIF *output* works now (pure-Rust `ravif`).
- **2026-12-01: Image outputs never carry metadata.** The `image` crate doesn't write EXIF/GPS, so "strip metadata" is always on and the UI says so. A "keep metadata" option can come later if customers ask.
- **2026-12-01: Lossy WebP via the `webp` crate** (libwebp). The `image` crate only writes lossless WebP.
- **2026-12-01: Image → PDF uses a small built-in writer** (`engines/pdf_write.rs`): one JPEG per page, page sized to the image at 96 dpi. "All images in one PDF" makes one job over all inputs.
- **2026-12-01: Outputs are written to a hidden `.part` file, then moved** to a name reserved with `create_new`. Parallel jobs can't pick the same name, and a cancelled job leaves nothing behind.
- **2026-12-01: Dependencies are optimized in dev builds** (`[profile.dev.package."*"] opt-level = 3`). Without this, image and AV1 encoding is too slow to test with `tauri dev`.
- **2026-12-01: ICO output is capped at 256×256** (format limit). Larger images are scaled down to fit.

## Phase 3 — Video Converter and sidecars

- **2026-12-01: ffmpeg 8.1 LGPL from BtbN/FFmpeg-Builds, pinned to a dated autobuild tag + SHA-256.** It is the only maintained LGPL Windows build. BtbN prunes old autobuild tags, so before release the archive must be mirrored to our own storage and `scripts/binaries.json` repointed (same hash). macOS has no pinned LGPL build yet; `fetch-binaries` says so and exits. That gets picked when we set up macOS CI.
- **2026-12-01: `fetch-binaries` uses the system `tar` (Windows' built-in bsdtar via `%SystemRoot%\System32\tar.exe`)** to unpack both zip and tar.xz without an npm dependency. A GNU tar earlier on PATH (Git Bash) can't read zips.
- **2026-12-01: Sidecars are spawned with `tokio::process`, not `tauri-plugin-shell`.** We need `kill_on_drop` (cancel = drop the job future), stderr/stdout streaming and no console window. The sidecar is found via `ABAY_BIN_DIR`, then next to the app exe (where Tauri puts `externalBin`), then `src-tauri/binaries/` in debug builds. No shell permission is granted to the webview at all, which is stricter than the spec's "allow only listed sidecars".
- **2026-12-01: H.264 encoder = first that passes a tiny test encode** (NVENC → QSV → AMF → MediaFoundation on Windows, VideoToolbox on macOS), else OpenH264. Tested once per app run. A hardware encode that fails on a real file is retried once with OpenH264. LGPL means no x264, so there is no CRF for H.264: "quality" levels map to a bitrate from bits-per-pixel × size × fps (0.10/0.07/0.045). VP9 (WebM) uses real CRF (28/33/38). AVI uses MPEG-4 Part 2 + MP3.
- **2026-12-01: Video options:** resolution never upscales; odd sizes are rounded down to even (4:2:0). Trim seeks with `-ss` before `-i` (fast and frame-accurate when re-encoding) and limits with `-t`. Only the first video and first audio track are kept; subtitles and data tracks are dropped. Cover art in audio files is not treated as video. GIF uses a palette (palettegen/paletteuse), 15 fps by default, loops forever, no audio. "Extract audio only" is the same as choosing an audio format.
- **2026-12-01: ffmpeg writes to the `.part` temp file with an explicit `-f <muxer>`.** `TempOutput` (fs_utils) deletes it on drop, retrying briefly off-thread because a just-killed ffmpeg can still hold the file on Windows.
- **2026-12-01: Video input has no extension filter** ("anything ffprobe reads"). Files ffprobe can't read fail as their own job with "not a media file". The file list shows ffprobe info (duration, size, codecs, fps) per file, probed lazily once per path.
- **2026-12-01: AVIF/HEIC/HEIF photo input is decoded by the ffmpeg sidecar** to PNG in memory (first picture; ffmpeg applies rotation unless "Rotate using camera orientation" is off). This replaces the phase 2 deferral above.
- **2026-12-01: Integration tests (`cargo test --features integration`) generate their own tiny clips with ffmpeg's `lavfi`** instead of committing fixture files.

## Phase 4 — Video Compressor

- **2026-12-01: Target size uses "encode, measure, correct" instead of classic two-pass.** OpenH264 (our LGPL H.264 encoder) has no two-pass stats mode. The first encode uses `bitrate = target × 96% × 8 / duration − audio`, with `-maxrate 1.5×` and `-bufsize 2×`. OpenH264 runs with `-rc_mode bitrate` (its default mode largely ignores `-b:v`; this also applies to the Video Converter). If the file lands outside 90–100% of the target, the bitrate is scaled by the miss and the file re-encoded (at most 3 encodes). The last encode may skip frames (`-allow_skip_frames`) so heavy-grain footage still fits. Target mode always uses OpenH264, because hardware rate control is too loose to hit a size. Quality mode uses the best working encoder.
- **2026-12-01: Too-small targets lower the resolution** (1080 → 720 → 540 → 480 → 360) when the budget falls below 0.04 bits per pixel, and audio drops toward 48 kbps first. If even 80 kbps of video does not fit, the job is refused with the minimum workable size. A generous target never spends more than the "high" quality bitrate.
- **2026-12-01: Output is always MP4 (H.264/AAC), named `<name> (compressed).mp4`,** so a compressed MP4 is never confused with its source in the same folder.
- **2026-12-01: Sizes use decimal MB (1 MB = 1,000,000 bytes)** everywhere in the UI, matching how upload limits are stated.
- **2026-12-01: Platform presets:**
  - WhatsApp: 15 MB, 720p, 30 fps.
  - Email: 24 MB, 720p, 30 fps.
  - Telegram: balanced, 1080p cap.
  - YouTube: high quality.
  - Instagram: balanced, 1080p, 30 fps.

  WhatsApp and email have hard limits, so they get target sizes; the others are quality-based.
- **2026-12-01: The size estimate before starting comes from the backend** (`estimate_compress`, the same `plan()` the job uses). "% saved" afterwards compares the ffprobe sizes of input and output.

## Phase 5 — Document Converter

- **2026-12-01: Pandoc 3.14, pinned with SHA-256 for Windows and both macOS architectures** (official jgm/pandoc releases, which are not pruned). Pandoc is GPL. It runs as a separate process and is never linked, which is the same arrangement the spec chose.
- **2026-12-01: Routing:**
  - Between text formats (DOCX, ODT, MD, HTML, EPUB, RTF, TXT), Pandoc converts directly.
  - To PDF: files LibreOffice opens (DOCX, DOC, ODT, RTF, TXT, HTML and the Excel/PowerPoint/OpenDocument formats) go straight to LibreOffice. Markdown and EPUB go Pandoc → DOCX → LibreOffice.
  - Excel, PowerPoint and .doc files can only become PDFs.
  - Converting a file to its own format is refused.
  - Plain text is read as Markdown, because Pandoc has no plain-text reader.
- **2026-12-01: No webview-print PDF fallback.** Without LibreOffice, PDF output is blocked in the UI and refused by the backend, with a clear message and a "Get LibreOffice" link (the spec's "dialog offering to install LibreOffice" option). Webview printing needs a print dialog, cannot run as a batch job, and gives poor fidelity.
- **2026-12-01: LibreOffice detection:**
  - The custom path from Settings is checked first, then the standard install folders (Program Files on Windows, /Applications on macOS).
  - The custom path must point to a program named `soffice`, checked in both the UI and the backend. Because the path comes from the webview, this stops it being used to run an arbitrary program.
  - Each run uses a private throwaway LibreOffice profile (`-env:UserInstallation`), so conversion works even while the user has LibreOffice open.
- **2026-12-01: Pandoc and LibreOffice runs have a 10-minute limit** (spec §4.3), and the process is killed when it is reached. HTML output embeds its images (`--embed-resources`). Images are dropped when converting to Markdown or TXT, so no extra media folders are written next to the output.
- **2026-12-01: The Settings screen does not exist yet,** so the LibreOffice path is chosen from the Document Converter itself and stored in the persisted settings store. It moves to Settings in phase 9 (polish).

## Phase 6a — PDF Toolkit (sub-tools 1–7)

- **2026-12-01: Phase 6 is split.**
  - 6a: merge, split, compress, rotate/reorder/delete, PDF→images, images→PDF, protect/unlock.
  - 6b: OCR. Tesseract has no portable Windows download (only an NSIS installer), so bundling it needs its own extraction step.
- **2026-12-01: qpdf 12.4.2 and PDFium chromium/8125, pinned with SHA-256 for Windows and both macOS architectures.**
  - Both have permissive licenses (Apache-2.0, BSD).
  - PDFium 8125 matches the API that pdfium-render 0.9.6 targets (`pdfium_latest` = 8125).
  - Both need their own libraries, so they ship as folders (`binaries/qpdf/`, `binaries/pdfium/`) through Tauri `bundle.resources` instead of `externalBin`.
  - `fetch-binaries` gained `dir` entries and download retries. The sidecar lookup checks `<root>/<name>/<name>`, and the resource folder is registered at startup.
- **2026-12-01: PDFium is bound once per process and used under a global mutex.** pdfium-render keeps its bindings global and refuses a second bind; PDFium itself is not thread-safe. Rendering runs on the blocking pool, and progress comes back over a channel.
- **2026-12-01: Passwords go to qpdf in an `@argfile` in a private temp folder** (deleted right after), never on the command line where other processes could read them. Protect uses AES-256 with the same user and owner password. "Wrong password" and "not a PDF" from qpdf become plain messages.
- **2026-12-01: qpdf runs with `--warning-exit-0`.** qpdf exits 3 for warnings on slightly malformed but usable PDFs, which are common, and the output is still good.
- **2026-12-01: Compress is quality-only:** qpdf `--optimize-images` at JPEG quality 80/65/45, plus recompressed streams and object streams. It does not reduce image DPI; that would need a PDF image rewriter and is parked. If the result is not smaller, the job row says "already compact".
- **2026-12-01: Output names:**
  - `<name> (merged)`, `(pages 1-3)`, `(compressed)`, `(edited)`, `(protected)`, `(unlocked)`.
  - Page images are `<name> p01.png`, …
  - Images→PDF reuses the image engine's combined-PDF writer.
- **2026-12-01: The page editor renders 140 px JPEG thumbnails** for up to 500 pages, and works on one PDF at a time. Rotations are relative to the page's current rotation. Deleted pages stay visible (faded) so they can be restored. Reordering uses arrow buttons instead of drag-and-drop: they are keyboard-accessible and are also used for ordering files in Merge and Images→PDF.

## Phase 6b — OCR

- **2026-12-02: Tesseract 5.4.0 (UB Mannheim Windows build, the standard one), unpacked from its NSIS installer with 7-Zip; the installer is never run.**
  - `fetch-binaries` downloads 7-Zip 26.06 (`7zr.exe` plus the full 7-Zip archive, both checked against their published SHA-256), caches it in `binaries/.tools`, and extracts the Tesseract installer.
  - Only `tesseract.exe`, its DLLs, `tessdata/pdf.ttf` and the `pdf`/`txt` output configs are kept (about 160 MB); the training tools are dropped.
  - UB Mannheim publishes no checksum, so its SHA-256 was recorded on first download (2026-12-02) and is pinned from then on.
  - The user approved this download-and-unpack step explicitly.
  - Pruning unused DLLs (cairo/pango are only needed by the training tools) is parked until it can be verified.
  - macOS Tesseract is not pinned yet.
- **2026-12-02: Language data: `eng` and `amh` from tessdata_best, pinned to commit e12c65a with SHA-256** (15.4 MB and 8.4 MB). "best" rather than "fast" because Amharic accuracy matters more than speed here.
- **2026-12-02: OCR pipeline:**
  - PDF pages are rendered with PDFium at 300 dpi as JPEG q85 (JPEG keeps the searchable PDF small: Tesseract embeds JPEG as-is).
  - Each page goes through Tesseract's `pdf` renderer (image + invisible text layer), and qpdf joins the pages. Images are OCRed directly.
  - Running page by page gives real progress and lets cancel stop between pages.
  - Output is `<name> (searchable).pdf`, plus `<name> (text).txt` when "Also save the text" is ticked.
  - Languages default to English + Amharic; at least one is required.
- **2026-12-02: The OCR integration test draws its own text** (English in Arial, Amharic in Ebrima, Windows fonts) with ffmpeg `drawtext`, then checks both the `.txt` output and the text layer read back from the PDF by PDFium. It needs Windows fonts and the integration feature.

## Phase 7 — Licensing

- **2026-12-02: Dev signing key is committed; production key comes from the build environment.**
  - `mock-license-server/dev-private-key.pem` and its public half (`DEV_PUBLIC_KEY` in `src-tauri/src/license/public_key.rs`) are committed so every developer and CI run agree without a first-run step (the spec had the mock server generate a key on first run).
  - Release builds embed `ABAY_LICENSE_PUBLIC_KEY`; without it, build.rs prints a warning that the build trusts the dev key.
  - The API base URL works the same way: `ABAY_LICENSE_API` sets it, and debug builds default to `http://localhost:8787`.
  - The HTTP client refuses plain `http://` except for localhost.
- **2026-12-02: Crates:**
  - `ed25519-dalek` 2 (`verify_strict` over the exact signed string, never re-serialized).
  - `keyring` 3 (Windows Credential Manager / macOS Keychain).
  - `reqwest` 0.12 with rustls (no OpenSSL to ship).
  - `machine-uid` + SHA-256 with an app salt for `device_id`, so the raw machine id never leaves the PC.

  The newer majors (ed25519-dalek 3, keyring 4) changed their APIs and are not needed.
- **2026-12-02: License JSON uses snake_case field names, exactly as in spec §7.1.** A real license signed by the mock server is a committed test fixture, which proves Node and Rust agree on bytes, encoding and key.
- **2026-12-02: Offline grace:**
  - Subscriptions keep paid limits until `validate_after + 14 days`; after that, paid features pause (with a message) until a validation succeeds. Lifetime licenses never validate.
  - Validation runs in the background at startup when due.
  - Server answers: "expired", "revoked" or "invalid key" remove the stored license; an offline failure keeps it (the grace period covers it).
- **2026-12-02: Deactivate calls the server first.** If the server can't be reached, the license is kept, so the device slot is never lost on our side while the server still counts it.
- **2026-12-02: Limits are decided in Rust at enqueue time:**
  - `enqueue_jobs` checks the file count and size against `Limits` and hands the limits to the tool's runner.
  - Runners apply hardware encoding (video, compressor), the watermark (compressor) and the OCR page cap (PDF).
  - Parallel jobs follow the license (`JobQueue::set_max_parallel`): paid = CPUs/2, between 1 and 4. Lowering it never interrupts running jobs.
  - A license for one tool (e.g. `TEST-PDF`) gives paid limits to that tool only; parallelism is paid if any tool is unlocked.
- **2026-12-02: "Per batch" = one Start press.** The free version allows 3 files per Start, max 200 MB each. Over the limit, Start is disabled with an Upgrade link in the UI, and the backend refuses with `AppError::Limit` ("Free version limit: …"), which the UI recognises to show Upgrade.
- **2026-12-02: Watermark:** free compressor output gets "Made with Abay Tools" in the bottom-right corner (semi-transparent, scaled to the video), drawn with an OS font (Arial / DejaVu). The recorder will use the same filter in phase 8.
- **2026-12-02: "Advanced presets" = the compressor's platform presets** (Telegram, WhatsApp, …). Free users see them with a lock that opens the pricing page. Presets only fill in settings anyone can set by hand, so this lock is UI-only by nature. The paid differences that matter (watermark, hardware encoding, limits) are enforced in Rust.
- **2026-12-02: The license dialog opens from the header chip** ("Free" / "Abay Tools – active"); it moves into Settings in phase 9. It is a native `<dialog>` (focus trap and Esc handling built in).
- **2026-12-02: Mock server** (`mock-license-server/`, Express 5):
  - Test keys: TEST-ALL, TEST-PDF, TEST-LIFETIME, TEST-EXPIRED, TEST-REVOKED; 2 devices per key; device list kept in memory.
  - `VALIDATE_AFTER_SECS` lets you test background validation without waiting 7 days.

## Phase 8 — Screen Recorder + editor

- **2026-12-02: Windows capture uses ffmpeg `gdigrab`** for whole screen, region and window (by title). Each pause ends a segment and resume starts a new one; the segments are joined with ffmpeg's concat demuxer (stream copy) when you stop. Segments are Matroska, so a crash still leaves playable video. ffmpeg is stopped with "q" on stdin, so files are finished properly; it is killed after 10 s if it hangs. `ddagrab` (GPU) is faster but cannot record a single window; it is a later performance option.
- **2026-12-02: Audio is captured in Rust with `cpal` (WASAPI), not ffmpeg.** The LGPL ffmpeg build has no WASAPI input, and DirectShow cannot record system audio.
  - System audio: WASAPI loopback (an input stream on the default output device).
  - The microphone is chosen by device name. Both tracks are written to 32-bit float WAV on a dedicated thread (cpal streams are not `Send`).
- **2026-12-02: Sync works through an "active clock":**
  - Audio is written only while the clock runs. The clock starts when ffmpeg reports its first captured frame (`-progress` on stdout), not when the process starts, and stops on pause.
  - Loopback delivers nothing while the PC is silent, so gaps longer than 100 ms are filled with silence, and the end is padded to the clock.
  - At stop, mic and system audio are mixed (`amix`, `normalize=0`) and muxed with the video (video stream-copied, audio AAC 192k).
- **2026-12-02: The recording is saved straight to the output folder as `Recording <date time>.mp4`,** then opened in the editor. The editor's export is a separate file, `<name> (edited).mp4`, so the original is never touched. Any existing video can also be opened in the editor.
- **2026-12-02: Editor:**
  - Timeline: parts (segments) over 24 thumbnails and a 600-bucket waveform.
  - Split at the playhead, delete a part, speed per part (0.5×–2×, from `atempo`'s range), mute a part. Trimming is a split plus a delete.
  - The preview skips cut parts and plays each part at its speed and mute setting.
  - Export: one ffmpeg filter graph (`trim`/`atrim` + `setpts` + `atempo` + `volume=0` per part, then `concat`, then the free-version watermark), run as a normal job.
  - Text overlays, title cards and the webcam overlay are "later", per the spec.
- **2026-12-02: The preview `<video>` uses Tauri's asset protocol with an empty scope.** Only files the recorder saves or the editor opens are allowed, one at a time (`asset_protocol_scope().allow_file`).
- **2026-12-02: Free limits:**
  - Recording stops at 5 minutes. A Rust ticker enforces this, and the UI explains why it stopped.
  - The editor export gets the watermark.
  - Hardware H.264 is paid-only, for both recording and export.
- **2026-12-02: Recording conveniences:**
  - 3-second countdown.
  - The app window is minimised while recording (optional) and restored when recording ends.
  - Global shortcuts during a recording: Ctrl+Shift+P pause/resume, Ctrl+Shift+S stop.
  - "Cursor highlight" is implemented as show/hide pointer; a highlight ring would need an overlay window (parked).
- **2026-12-02: The region is entered as numbers** (x, y, width, height in physical pixels). Picking a region by dragging over the screen needs a transparent overlay window (parked).
- **2026-12-02: macOS recording is not implemented yet** (ScreenCaptureKit cannot be built or tested on the Windows dev machine). The recorder says so on non-Windows systems; the editor works everywhere.
- **2026-12-02: Real recording is not covered by automated tests,** because it would capture the developer's screen and microphone. Covered automatically:
  - The capture/mux/export argument builders.
  - The active clock and silence padding.
  - A real export (trim + cut + 2× + mute + watermark) on a generated clip.

  The spec's done check (record 2 minutes with mic and system audio, trim, cut, export) is manual.

## Product & subscription (owner decisions)

- **2026-12-02: abaytools.com is the company site for several products.** This app is **"Abay All-in-One Tools"** (`brand.ts` + `tauri.conf.json`). In-app links go to the product's pages: `/all-in-one`, `/all-in-one/pricing`, `/account/devices`.
- **2026-12-02: One subscription unlocks every tool.** Plans: 1 month, 3 months, 6 months, 1 year (`1m`/`3m`/`6m`/`1y`). There are no single-tool licenses: the standalone apps (phase 10) are unlocked by the same subscription. `products` stays in the license (always `["*"]`) so the format can grow if bundles are ever sold.
- **2026-12-02: Licenses carry `"app": "allinone"`;** the app rejects licenses for other Abay products (`LicenseError::WrongApp`). The real license server must check the product on activate and validate as well.
- **2026-12-02: Renewals need no new key.** At startup, an expired stored license is re-validated. If the customer renewed on the website, the server answers with the new end date and paid features return automatically. With 7 days or fewer left, the license dialog shows a reminder with a Renew link.
- **2026-12-02: Mock server keys are now** TEST-1M, TEST-3M, TEST-6M, TEST-1Y, TEST-EXPIRED, TEST-REVOKED (replacing TEST-ALL, TEST-PDF and TEST-LIFETIME). Lifetime licenses (no end date) are still understood by the app but not sold.
- **2026-12-02: Both activation paths: license key and "Sign in with your Abay account".** Sign-in returns the same signed license as the key (`/api/login`), so the security model and offline handling are identical. The password is sent once over HTTPS and never stored by the app; only the signed license is kept in the keychain.
- **2026-12-02: Ended subscriptions are remembered, not forgotten.**
  - When the stored license has expired (signature and device still valid), the app shows "Your subscription ended on …", offers Renew and "Check my subscription", and runs as the free version.
  - The key stays stored, so a renewal on the website is picked up at the next start or check.
  - The server answering `expired` no longer deletes the stored license; only `revoked` / `invalid_key` do.
- **2026-12-02: Mock server additions:**
  - `/api/login` with test@abaytools.com / test1234 (TEST-1Y) and ended@abaytools.com (no subscription).
  - `TEST-SHORT` ends 2 minutes after activation.
  - `/dev/renew {key, months}` simulates paying for a renewal, using the real renewal rule.

## Phase 9a — Screenshot & quick capture (foundation)

- **2026-12-03: Phase 9 is split.**
  - 9a: tray/background mode, start with Windows, global shortcuts, the capture overlay (region / window / whole screen), save + clipboard + corner preview, screenshot → text (OCR), Screenshot page.
  - 9b: annotate editor with blur, delayed capture, colour picker, screen → GIF, quick recording from a shortcut, free/paid split.
- **2026-12-03: Shortcuts: option B (no PrtScn takeover).**
  - Ctrl+Shift+X: screenshot; region, window or whole screen are all chosen in the overlay, so one shortcut covers all three.
  - Ctrl+Shift+Alt+T: screenshot → text.
  - Ctrl+Shift+T (reopen tab) and Ctrl+Shift+R (hard reload) were avoided: browsers use them.
  - Shortcuts another app already owns are shown as "taken" on the Screenshot page instead of failing startup.
  - Changing shortcuts and PrtScn support come with the Settings screen.
- **2026-12-03: Background mode:**
  - Tray icon (left click opens the app; right-click menu: screenshot, screenshot → text, Screen Recorder, open, Start with Windows, Quit).
  - Closing the main window hides it to the tray.
  - A single-instance guard: a second launch shows the running app.
  - The main window starts hidden; it is shown unless launched with `--minimized` (autostart).
  - The main window is hidden, not destroyed, in 9a. Destroying it to save memory is a later optimisation.
- **2026-12-03: Start with Windows** (tauri-plugin-autostart) is switched on once at first launch. After that the user's choice (tray menu or Screenshot page) is kept, and it is never forced on again.
- **2026-12-03: Capture design:**
  1. The shortcut freezes every monitor first (xcap, native, no ffmpeg start-up), then opens one borderless overlay per monitor showing its frozen picture. The selection is over a still image, so menus and tooltips stay as they were when the key was pressed.
  2. The overlay maps CSS pixels to physical pixels with the image/window size ratio, so 125/150% display scaling is handled.
  3. A click picks the topmost window under the cursor (xcap window list, z-order), Enter takes the whole monitor, Esc or right-click cancels.
  4. When started from the app's own button, the main window is hidden for the capture and shown again after.
- **2026-12-03: After capture:**
  - Saved as `Screenshot <date time>.png` in Pictures/Abay Screenshots (changeable), always copied to the clipboard (arboard).
  - A small always-on-top preview in the bottom-right corner offers Copy, Show in folder and Delete, and hides itself after 8 s unless the mouse is over it.
  - Delete only ever removes the file that preview is showing.
- **2026-12-03: Screenshot → text:**
  - The region is enlarged 2–3× (screen text is about 96 dpi) and run through the bundled Tesseract with the chosen languages (default English + Amharic).
  - The text is copied to the clipboard and shown in the preview.
  - Free during 9a; the free/paid split is decided in 9b.
- **2026-12-03: Overlay and preview windows load the same page;** the window label picks the UI (`main.tsx`). They share the main window's capability, which is limited to the main, `overlay-*` and `preview` windows.
- **2026-12-03: "Screenshot" is a 7th tool page** (and later a standalone "Abay Screenshot" app). It has no batch jobs; `enqueue_jobs` refuses it.

## Phase 9b — Annotate, colour, quick recording, GIF, shortcuts

- **2026-12-03: Annotate editor:**
  - An HTML canvas in the main window: arrow, box, ellipse, line, pen, highlighter, text, numbered steps, blur (pixelate), crop, colours, three thicknesses, undo/redo (Ctrl+Z / Ctrl+Y), Ctrl+S to save.
  - Shapes are kept as data, so undo is exact.
  - Blur pixelates whatever is under it, with blocks scaled to the area so text cannot be read back.
  - Saves a new file `<name> (edited).png` next to the original (never overwriting it) and copies it to the clipboard.
  - The picture reaches the canvas as a data URL (`image_data_url`): a canvas that draws a file-URL image becomes "tainted" and cannot be exported.
- **2026-12-03: Free vs paid in capture:**
  - Free: screenshots, delay, colour picker, quick recording and GIF (5-minute limit, as the recorder), and basic annotate (arrow, box, text, crop).
  - Paid: screenshot → text (enforced in Rust before the overlay opens; free users get an Upgrade prompt in the corner), and the full annotate tools.
  - The annotate lock is UI-only, because the editor's output is just a picture (same reasoning as the compressor presets).
- **2026-12-03: Colour picker:** an overlay mode with a 10× magnifier (CSS zoom of the frozen picture, no canvas reads). Clicking copies `#RRGGBB`, read by Rust from the frozen picture. Default shortcut Ctrl+Shift+Alt+C.
- **2026-12-03: Quick recording:**
  - Ctrl+Shift+Alt+R (or the tray / Screenshot page) opens the overlay. Drag, click a window or press Enter, and recording starts immediately (30 fps, pointer shown, computer sound on).
  - A small floating bar (timer, pause, stop) sits at the top of that screen. It is excluded from screen capture with `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`, so it never appears in the video.
  - Pressing the record shortcut again stops the recording.
  - The result goes to the Screenshots folder, with a corner preview offering Open in editor, Show in folder and Delete.
- **2026-12-03: Screen → GIF:**
  - Same flow, recorded without sound.
  - Converted with one palette for the whole clip (palettegen `stats_mode=diff` + Bayer dithering), 12 fps, at most 960 px wide, looping.
  - The temporary MP4 is removed.
  - GIF has no shortcut by default (tray and Screenshot page).
- **2026-12-03: Delay:** 0/3/5/10 s before the screen freezes (screenshots and text only), to open menus first.
- **2026-12-03: Shortcuts can be changed:**
  - Click the shortcut, press the new keys.
  - PrtScn and F13–F24 may be used alone; everything else needs a modifier.
  - Shortcuts are validated (parseable, no duplicates) and re-registered at once; ones another app owns show as taken.
  - When PrtScn is chosen and Windows gives PrtScn to the Snipping Tool (registry `PrintScreenKeyForSnippingEnabled`, treated as on when missing, as on Windows 11 22H2+), the page explains this and opens the right Windows settings page (`ms-settings:easeofaccess-keyboard`).
- **2026-12-03: Text in annotations is typed in an inline box at the click point,** not `window.prompt` (unreliable inside the webview). Fonts fall back to Nyala/Ebrima so Amharic draws correctly.

## Language
- The app and website are English-only (international audience). No Amharic interface. Tesseract still ships the Amharic OCR language as a reading option.

## Phase 9c — Finishing background mode
- Closing the main window **destroys** it (and the corner preview is closed, not hidden) to save memory. Exception: if a job is running or a Recorder-page recording is in progress, it is only hidden, because that page holds the controls. `RunEvent::ExitRequested` without an exit code is prevented, so the app stays in the tray. Quit (exit code 0) still exits.
- Opening the window again re-creates it from the `main` config. Tray/preview actions ("open Recorder", "edit this screenshot") are stored as a pending **intent**, and the page takes it on load and on `app://intent`, so nothing is lost while the new window loads. This replaces the `app://navigate` / `app://edit-*` events.
- The first close shows a corner notice ("still running in the tray"), once.
- Shortcut conflicts: at startup, shortcuts another app owns are announced in a corner notice with a "Change shortcut" button. The Screenshot page already marks them in red.
- Recorder "Part of the screen" uses the capture overlay (new `pick` mode), which returns desktop coordinates to the page. The x/y/width/height inputs were removed.
- Fixed: the Snipping Tool registry path had lost its backslash (`Control Panel\Keyboard`), so detection always assumed "on".

## Polish — Settings screen
- One page at `/settings` (gear icon, tray "Settings", and the "shortcut taken" notice). Tool-specific options stay on each tool's page.
- **Parallel jobs** and **hardware encoding** are stored by the backend (`app.json`) because Rust enforces them: they can only *lower* what the license allows (`AppPrefs::apply`). All limit checks use the license limits with the preferences applied.
- **Theme** (system/light/dark) is a frontend setting. Dark mode is a `.dark` class on `<html>` (Tailwind `@custom-variant dark`) instead of the media query. Every window applies it on load, and the `storage` event keeps open windows in step.
- Shortcuts and screenshot options are one shared component, shown on both the Screenshot page and Settings. The LibreOffice picker is shared with the Document Converter.
- No language option: the app is English-only.

## Polish — updater, release, errors, Tesseract
- **Updater**: `tauri-plugin-updater` with a minisign key pair made on 2026-12-03 (private key outside the repo, see `docs/RELEASING.md`). Endpoint `https://abaytools.com/downloads/all-in-one/latest.json`. Updater files are only built in CI (`tauri.release.conf.json` sets `createUpdaterArtifacts`), so local `tauri build` needs no secrets. Background check at most once a day and silent on failure. The Settings check shows errors.
- **Release workflow** is Windows-only until macOS engines are pinned. It fails fast if `ABAY_LICENSE_PUBLIC_KEY` is missing, because a release with the dev key (whose private key is in the repo) would let anyone forge licenses.
- **Errors**: `friendlyError()` maps common failures (disk full, access denied, missing file, password, damaged file, timeout) to one sentence. Our own short messages pass through without the "Invalid options:" prefix. Anything long becomes "Something went wrong" with the raw text behind Details.
- **Tesseract trim**: the include list is the transitive import closure of tesseract.exe (read from the PE import tables). Pango, cairo, ICU and glib are only used by training tools.

## Phase 10: build flavors (2026-12-03)
- `scripts/flavors.mjs` holds the flavor table (name, slug, engines); `scripts/build-flavor.mjs <flavor>` writes `src-tauri/tauri.<flavor>.conf.json` (git-ignored) and runs `tauri build --config` with `ABAY_FLAVOR` set. Extra args pass through, e.g. `--config src-tauri/tauri.release.conf.json` in CI.
- The overlay is a JSON merge patch: `externalBin` is replaced; unused engine folders are removed from `resources` with `null`.
- Engines per flavor: video/compress/recorder = ffmpeg+ffprobe; image = ffmpeg (HEIC); docs = pandoc; pdf = qpdf+pdfium+tesseract; screenshot = ffmpeg (GIF) + tesseract (screenshot → text).
- Each standalone app has its own identifier (`com.abaytools.<flavor>`), exe name (`abay-<slug>`), install folder, settings, and update feed (`abaytools.com/downloads/<slug>/latest.json`). They install side by side with the full app. The license is shared (one subscription, every app); each app activates on its own, on the same device id.
- Tray icon, global shortcuts, start with Windows and "keep running when closed" exist only in the full app and Abay Screenshot. The other standalone apps quit when their window closes. The tray "Screen Recorder" item is only in builds that have that page.
- Standalone apps hide the sidebar and show a "Get all tools" link to the All-in-One product page.
- Icons: all flavors use the main icon until per-app icons are designed.
- Release workflow (2026-12-03): one checks job, then a matrix of 8 builds (suite + 7 flavors) uploading to one draft release with `gh`, instead of tauri-action, whose single `latest.json` would be overwritten by each app. Installers are NSIS only (the updater uses NSIS) and are renamed `abay-<slug>_<version>_x64-setup.exe` (no spaces). Feed URLs use the `DOWNLOAD_BASE_URL` repo variable (`{slug}` placeholder), defaulting to the GitHub release.

## Accessibility pass (2026-12-03)
- Checked: text contrast in both themes (all ≥ 4.5:1 after fixes), focus visibility, labels on icon-only buttons (all present), image alt text, dialog (native `<dialog>`: focus trap + Esc), Esc in capture overlays, `lang="en"`.
- Fixed: one global `:focus-visible` ring; inputs/selects use Border Strong (3:1, WCAG 1.4.11); dark Blue Tint and Border Strong adjusted for contrast; progress bars named after their file; a polite live region announces "N of M done, K failed" (not every percentage); sidebar labelled "Tools".
- Known limit: drawing on screenshots (Annotate) and dragging capture areas need a mouse. Text, colour and tool buttons are keyboard-accessible.

## Parked items finished (2026-12-04)
- **LibreOffice speed**: one profile kept at `<cache>/abaytools/libreoffice-profile` instead of a fresh one per run (creating it was most of the ~1 minute). Two soffice processes cannot share a profile, so Office conversions take turns behind one async lock. A failed run deletes the profile so a damaged one cannot break every later run.
- **Keep photo info**: off by default (privacy: GPS). Written for JPG, PNG and AVIF through the `image` crate's EXIF support; WebP (separate `webp` crate), TIFF, BMP, ICO, PDF and HEIC/AVIF inputs (decoded by ffmpeg) still come out stripped, and the page says so. When the pixels were turned upright, the orientation tag is reset to "normal" so viewers do not rotate twice.
- **ddagrab**: used for a screen or region when the PC has exactly one monitor (its coordinates then match the virtual desktop; mapping DXGI outputs to monitors on multi-monitor/multi-GPU PCs is unreliable). Windows and multi-monitor setups keep gdigrab. If ddagrab fails to start (remote desktop, old drivers), the session switches to gdigrab for good.
- **Cursor ring**: a 56 px transparent, click-through, always-on-top window moved to the pointer every 16 ms while recording. It is not excluded from capture (unlike the recording bar), so it appears in the video. Off by default; only on the Recorder page (not quick recordings). Gold ring: it is a video effect, not app chrome.

## Single-tool licenses in the app (2026-12-05)
- The website now sells single tools (`products: ["pdf"]`) as well as All-in-One (`["*"]`). The header badge names what is unlocked ("Abay PDF Toolkit – active" in the full app); a standalone app only shows "active" when the license covers its own tool. The license dialog says which tools are unlocked and points to the upgrade (unused days count as credit). Free limits still apply per tool in Rust.
- The real license server lives in `AEdward/abaytools-web` with the same API as `mock-license-server`.

## Quick wins: join videos, burn subtitles (2026-12-05)
- **Join** is an option of the Video Converter, not a new tool: one job for the whole list, in list order (drag to reorder). Clips are fitted (scale + pad) to the first clip's size and frame rate (max 60), clips without sound get silence of their length, then the converter's normal encoder settings apply. Trim and subtitles are off while joining.
- **Subtitles** (.srt/.ass/.ssa/.vtt) are burned with ffmpeg's libass filter. The file is copied into a work folder as `subs.<ext>` and ffmpeg runs there, so no Windows path escaping is needed in the filter. With a trim start, timestamps are shifted so the lines still match. Amharic renders through Windows' Ebrima font (DirectWrite).
- **GIF maker** needed no new code: the Video Converter already makes GIFs (trim, size, fps) and reads GIFs.

## Level the volume (2026-12-05)
- The audio cutter already existed (Video Converter trim + audio formats). Added "Level the volume": one-pass `loudnorm` to -16 LUFS / -1.5 dBTP, the usual level for podcasts and streaming. Joined files are levelled as one piece after the join. Checked for real: a quiet tone went from -47.8 to -16.0 LUFS.

## Quick wins: image watermark/rename, PDF stamp, PDF image DPI (2026-12-06)
- **Image watermark** is drawn in Rust with `ab_glyph` and a system font: Arial first, Ebrima for Amharic, Segoe UI; a soft shadow keeps white text readable on light photos. Logo watermarks are scaled to a % of the image width. Watermarked output is 8-bit RGBA.
- **Rename** pattern: `{name}` and `{n}` (zero-padded to the batch size); characters Windows forbids become `_`; the usual non-clashing names still apply.
- **PDF stamp** (one backend op, three cards: Page numbers, Watermark, Sign) uses PDFium: Helvetica for Latin text, Ebrima (as a CID font) when the text needs it, so Amharic headers stay real, searchable text. The watermark is diagonal, grey, with the chosen opacity. The signature is an image at a preset spot; drag-to-place and drawn signatures are left for later.
- **PDF image DPI**: PDFium re-samples images shown above the chosen DPI (with 20% leeway), the page content is regenerated, then qpdf recompresses as before. Text and vector content are untouched, unlike rasterising whole pages.

## Plan levels in the app (2026-12-07)
- Licenses may carry `tier` ("basic" / "pro"); missing = Pro, so older keys keep working. Lifetime = Pro with no end date.
- Limits: Free 10 files / 500 MB / 15 min recordings / OCR 10 pages / 1 job / watermark on recordings; Basic 50 files / 2 GB / 60 min / OCR 100 / 2 jobs / no watermark / hardware speed-up; Pro unlimited, up to 4 jobs, AI features. Rust enforces them as before.
- The free watermark is on recordings only; compressed videos are no longer watermarked.
- Limit errors say "Plan limit: your plan …" (not "free version"), and the UI tells Free from paid by the watermark flag, since Basic also has file limits.
- The header badge shows Basic, Pro or Lifetime. The mock server has TEST-BASIC and TEST-LIFETIME keys.

## Document Converter without LibreOffice (2026-12-07)
- **A: one-click install.** "Install LibreOffice for me" finds the newest stable version in the official listing (download.documentfoundation.org), downloads the 64-bit MSI with progress, checks it against the official `.sha256` **and** that Windows reports a valid Authenticode signature from "The Document Foundation" (the path reaches PowerShell through an environment variable, never inside the script), then runs `msiexec /i … /passive /norestart` (Windows asks for permission). Cancelled = no error; another install running = clear message.
- **C: built-in fallback.** Without LibreOffice, Word / ODT / RTF / Markdown / HTML / EPUB / TXT still become PDFs: Pandoc writes a Typst document (images extracted into the work folder), then the bundled **Typst 0.15.1** (Apache-2.0, ~50 MB, pinned by SHA-256) makes the PDF with `--root` limited to the work folder. Pandoc's own `--pdf-engine` was not usable because it insists the program is named exactly "typst". Amharic renders via the system fonts. Excel, PowerPoint and old .doc still need LibreOffice; the UI blocks only those.
- Typst ships in the full app and in Abay Document Converter.

## Full review fixes (2026-12-07)
- **Pandoc runs with `--sandbox`.** A document from someone else cannot pull other files from this computer into the output. Trade-off: Markdown/HTML that points at images in other files no longer embeds them; images inside Word/ODT/EPUB still come through.
- **LibreOffice install:** the version listing and the `.sha256` come only from documentfoundation.org / libreoffice.org over HTTPS (redirects may not leave those domains). The MSI may come from any mirror, even plain HTTP, because it must then match that checksum *and* carry The Document Foundation's Authenticode signature.
- **Content Security Policy** set for all windows (self only; images/video from `asset:`, `data:`, `blob:`; IPC). `devCsp` is off so Vite's live reload still works. Not done (bigger change, recorded for later): an allow-list of paths picked in dialogs, and per-window command permissions.
- **License time never runs backwards.** Checks use the latest of: the computer clock, the license's `issued_at`, and the latest time seen before (kept in the OS keychain, updated when jobs start, moved forward by how long the app has been running). Turning the clock back no longer keeps an ended or unconfirmed license working.
- **Teams keys are sign-in only.** Typing a Teams key returns `team_sign_in` (the app explains it). Each team computer remembers who signed in, so removing a person frees their seat at once and their app returns to the free version at its next check.
- Plan limits are checked when jobs are queued, not again when they start: work already queued finishes with the limits it was accepted under (on purpose).
- The job list keeps up to 500 jobs; past that, finished ones are dropped.
- `build.rs` refuses to build if `ABAY_LICENSE_PUBLIC_KEY` is the development key.

## AI features: automatic subtitles and background removal (2026-12-07)
- **Pro only** (the existing `ai` limit). Checked in Rust when jobs are queued ("Plan limit: …"); the UI shows an upgrade link instead of the options.
- **Models are downloaded on first use**, not bundled: Whisper *base* (148 MB, "Standard") and *small* (488 MB, "Better") from huggingface.co/ggerganov/whisper.cpp; *U²-Netp* (4.6 MB, Apache-2.0, from rembg's GitHub release). Silueta (44 MB) was tried first but took ~90 s per photo in tract; U²-Netp takes ~3 s (+3 s to load once per batch). Each is pinned by exact size and SHA-256, downloaded over HTTPS only to `<app local data>/models` as `.part`, then renamed. Cancel + remove are available. Everything runs on the computer; nothing is uploaded.
- **Subtitles:** whisper.cpp **b5907** CPU build (MIT) is bundled as a folder engine (`binaries/whisper/`: whisper-cli renamed to whisper.exe + whisper.dll + ggml DLLs; ggml picks the best CPU backend at run time). In the full app and Abay Video Converter. ffmpeg extracts the trimmed audio (16 kHz mono WAV), whisper writes an .srt (lines ≤ 60 chars, optional translate-to-English). Modes: `.srt` only (also for audio files; nothing re-encoded), or burned into the video plus the `.srt`. For a trimmed video the .srt matches the output; the burn step shifts it back onto the source timeline.
- **Background removal:** pure-Rust ONNX (tract), no extra DLLs. 320×320 input, rembg's normalisation, mask stretched and resized back, used as alpha. Formats without transparency (JPG, BMP, PDF) get the chosen background colour. The model loads once per batch.
- macOS: whisper is Windows-only for now (add pinned macOS builds with the rest of the Mac work).

## Free plan: daily uses per app (2026-12-08)
- The owner chose a daily limit that differs per app and is the same on the desktop and the website ("generous" set): Video Converter 10, Image Converter 50, Document Converter 20, PDF Toolkit 20, Video Compressor 10, Screen Recorder 5 recordings, Screenshot 50. Paid plans have no daily limit.
- One file = one use (a batch of 8 uses 8; a join of 3 files uses 3). Counted when the job is accepted, so a failed or cancelled conversion still counts (simplest; the limits are generous). Recorder: each recording (incl. quick recordings and GIFs) counts; exporting an edit does not. Screenshot: each saved screenshot or screen-text capture counts; colour picks and area picks do not.
- Desktop: counts in `<app local data>/usage.json`, by local date taken from the license clock that never runs backwards. Enforced in Rust ("Plan limit: …"); the free banner shows "N of M left today".
- Website: the same numbers in `resources/js/tools/daily.js`, kept in the browser's localStorage. This is a nudge, not a lock: clearing site data resets it (the tools run in the browser, so a server-side count would need uploads or tracking we don't want).

## Competitor gaps closed (2026-12-08)
- **PDF to Word** (also ODT, RTF, text): LibreOffice with Writer's PDF import (`--infilter=writer_pdf_import`), in the Document Converter (PDF accepted as input) and as a PDF Toolkit card. Scanned PDFs (no text in the first pages) are refused with a pointer to OCR. Layout of complex PDFs can shift; said in the UI.
- **Image crop / rotate / flip**: applied after auto-rotation, before resizing. The crop is drawn on the first image (with 1:1, 4:3, 3:2, 16:9, 9:16 shapes) and stored as shares of the picture, so one box works for a whole batch.
- **AV1** ("Smaller file"): SVT-AV1 (royalty-free, already in our LGPL ffmpeg), preset 8, CRF 28/35/42 or a bitrate; Video Converter for MP4/MKV/WebM and the Compressor (same target size, sharper). **H.265 left out on purpose** (patent licensing).
- **Redact**: search the words (PDFium) and replace every page with a match by a 200-DPI picture of itself with black boxes burned in — nothing hidden survives. Pages without matches are copied untouched. (Trade-off: redacted pages are no longer selectable text.)
- **Repair** (qpdf rewrite), **Crop pages** (% per side, crop + media box), **Compare** (page-by-page text diff, HTML report).
- **Scrolling capture** (Screenshot): select an area; the app scrolls it with the mouse wheel, captures, finds where each picture continues the last (row signatures) and stitches. Stops at the page end, 20,000 px or 60 steps. Windows only for now. Pages with sticky headers or moving content may stop early.

## Second round of competitor gaps (2026-12-09)
- **PDF to Markdown**: PDF → DOCX (LibreOffice) → Markdown (Pandoc); also a format in the PDF Toolkit's "PDF to Word" card and the Document Converter.
- **Scan to PDF** (PDF Toolkit): photos/scans in order → one PDF (image engine) → OCR text layer; OCR page limits apply.
- **Blur faces** (Image Converter, Pro): UltraFace RFB-320 (MIT, 1.1 MB, downloaded on first use, pinned SHA-256); anchors + softmax + box decoding + NMS written in Rust; faces grown 15% and blurred with sigma ≈ size/8. Verified on a standard test portrait.
- **Upscale 2×/4×** (Image Converter, Pro): Real-ESRGAN general x4v3 (BSD-3, 4.9 MB, downloaded on first use); 96 px tiles with 8 px overlap; 2× is the 4× result scaled down; alpha kept; pictures up to 2000 px.
- Comparison pages on the website updated; new Abay vs iLovePDF (28 of 33) and Abay vs iLoveIMG.

## 2026-12-09: Linux version (stages 1 and 2)
- Target: x86_64 glibc (Ubuntu 24.04+, Fedora 40+, Debian 13), built on ubuntu-24.04 runners: xcap's PipeWire bindings need PipeWire 1.0 headers, which 22.04 lacks. AppImage is the self-updating package; .deb/.rpm update through the website for now.
- Tesseract has no portable Linux build: packages depend on the distro's tesseract and we ship only the language data. The AppImage needs it installed for OCR (clear message if missing).
- whisper.cpp has no official Linux binary: compiled in CI from the pinned, SHA-checked source tarball (CPU, no -march=native).
- qpdf's Linux zip needs its own libraries: they sit next to it and sidecar.rs sets LD_LIBRARY_PATH for folder engines.
- Recording: X11 only for now (x11grab). Sound comes from `parec` per recording segment as raw PCM (safe to stop at any moment), converted to WAV before the normal mux, so pauses stay in sync like the Windows path. A window is recorded as its rectangle at start.
- Wayland recording is deferred: ffmpeg cannot use the screen-share portal; the recorder shows how to choose the X11 session.
- Website keeps "Linux coming soon" until a real-machine test passes.
- Wayland recording (added same day): xcap's portal recorder delivers RGBA frames; a writer task feeds the newest one to ffmpeg's stdin at the chosen frame rate (repeats when the screen is still), cropped to the area. One permission prompt per recording.
- Website shows Linux downloads only when `ABAY_LINUX_DOWNLOADS=true`, after the real-PC test.
- Hosting: Yegara cPanel. Free recording length stays 15 minutes.

## 2026-12-09: PDF to Excel/PowerPoint, spreadsheets, PDF editor, PDF/A, AI text
- PDF to Excel: PDFium gives every character with its box; lines are grouped by vertical centre, split into cells at gaps over 0.55× the line height (word spaces are ~0.25×), and cell left edges are clustered into page-wide columns. One sheet per page. Simple and predictable; merged cells and rotated text are not handled.
- PDF to PowerPoint: our own minimal PPTX writer (master, layout, theme, one picture per slide). Pages as pictures, as planned ("simple").
- Spreadsheets: calamine reads XLSX/XLS/ODS, the csv crate reads CSV (delimiter sniffed, Latin-1 fallback); rust_xlsxwriter writes XLSX; ODS is written by hand (mimetype + manifest + content.xml); CSV is written as UTF-8 with BOM so Excel shows Amharic. Sheet -> PDF prefers LibreOffice (keeps Excel's print layout) and falls back to Typst tables.
- PDF editor: added pictures and shapes (rect, ellipse, line, highlight) to the existing "Fill" operation instead of a new tool; shapes are drawn first so text and pictures sit on top.
- PDF/A: Typst 0.15 cannot embed PDF pages in PDF/A, and Ghostscript is AGPL. So each page becomes a 200 DPI picture with the original text placed invisibly over it (searchable, valid PDF/A-2b). Form fields and links are dropped (documented in the UI).
- AI summary/translate: llama.cpp (MIT) `llama-completion` as a folder engine, Qwen2.5 1.5B Instruct Q4_K_M (Apache-2.0, 1.1 GB) downloaded on first use and checked by SHA-256. Long texts: 6000-character pieces summarised, then combined (in groups of 8 when needed); translation in 2500-character pieces. Pro only. Amharic translation quality is limited with a 1.5B model (said in the UI).

## 2026-12-09: small items
- What's new: notes live in en.json `changelog` per version; shown once after the version changes (a fresh install only records its version).
- Review request: once, after 5 successful jobs, to Trustpilot (needs no store listing). "Not now" also ends it.
- Crash reports: off by default. Rust panics are saved to `<app data>/crashes` and sent on the next start only when on (deleted either way); window errors are sent live, at most 5 per session. Paths, e-mail addresses and the user name are removed in Rust before sending, because the window's security policy blocks other sites. Website: POST /api/crash (10/min per IP, 5,000 per day), admin "App crash reports" grouped by first line.
- Engine mirror: content-addressed copies (`engines/<sha256>-<name>`) on the same R2 bucket; releases never delete them and the 9 GB guard counts them.
- Education: 50% single-use code, valid 30 days, sent to the school address (that is the proof); one per school address; extra school domains via ABAY_EDUCATION_DOMAINS.
- winget/Chocolatey: manifests generated from the published installer (stable R2 URL + SHA-256); submission stays manual (both need a person to open a PR or push with an API key).
- Wayland scrolling capture: remote-desktop portal (ashpd, async-io like xcap) sends discrete scroll steps; Wayland apps cannot move the pointer, so the user keeps it over the page.

- 2026-12-10: Linux is offered as the All-in-One only (release.yml builds Linux for `suite`; the single apps are Windows only). A release drops from ~4.5 GB to ~1.5 GB on R2.
- 2026-12-10: Abay To Do (spec docs/ABAY_TODO_SPEC.md) is a standalone flavor in this repo, not included in the All-in-One bundle. Desktop first; mobile apps later in React Native (reuses the TypeScript sync engine, date parser and recurrence rules).
- 2026-12-11: Vision: one subscription for hundreds of tools across categories (Files & Media, Productivity, Writing & Text, Calculators, Traders, Content Creators, ...). Each product is a desktop app where needed, web-only where that is enough, decided per product.
- 2026-12-11: Calculators are one standalone app, Abay Calculator (percentage, loan and mortgage, VAT and sales tax), not separate web tools. Dropped: Ethiopian salary, age and date, unit and currency converter. Abay Tools builds international products only (no Amharic or Ethiopia-specific tools).
- 2026-12-13: Abay Trading Journal (spec docs/TRADING_JOURNAL_SPEC.md) is flavor `journal` with its own app shell (`src/journal/JournalApp.tsx`); `App.tsx` picks it at build time. Not in the All-in-One bundle and not yet in the release matrix. v1 is offline and Windows only: SQLite (rusqlite, bundled) at `Documents\Abay Trading Journal\journal.db`, opened on first use. Money is integer minor units; commission and fees are entered as positive costs, swap is signed. Times are stored as UTC and shown in the chosen zone (default: the PC's). The free-tier one-account limit is enforced in phase 9 with the license work. The journal icon uses the All-in-One icon until its own is designed.

## 2026-12-14 — Trading Journal phase 3
- Notes are plain multi-line text for v1 (with templates), not a rich-text editor. Simpler, safe to store and search; rich text can come later without changing the data.
- The trade chart with entry/exit (F-2.1) and the running P&L line (F-2.5) move to phase 7, where candles are loaded for MAE/MFE and replay. The news marker (F-2.6) waits for an economic-calendar source.
- Editing a trade's numbers no longer overwrites its notes; notes, rating, setup and grade are saved by the trade journal.
- Daily pages are keyed by the date in the journal's chosen time zone, so changing the zone later keeps notes on the date they were written for.

## 2026-12-15: Trading Journal phase 9
- Free version: 1 trading account (live/demo/prop); backtest accounts are free and unlimited. Checked in Rust when an account is saved; the licence unlocks it with product "*" or "journal" (the journal isn't a ToolId).
- Backup = one .zip with `journal.db` (made with `VACUUM INTO`) and `media/`. Daily automatic backup in `backups\` on app start, newest 7 kept. Restore checks the zip (only `journal.db` and `media/...`, no `..`), refuses a newer database version, backs up the current data first ("Before restore …"), then swaps the files with the database closed.
- `abay-mt5.exe` is built on the release runner with PyInstaller (one file, console build started with CREATE_NO_WINDOW) from `helpers/mt5/requirements.txt`; build-flavor adds it next to the app's exe for release builds only. Dev runs keep using the Python script.
- Backtest trades: profit = risk x R, size saved as 1, a bar touching both stop and target counts as the stop.

## 2026-12-16: Trading Journal next build
- Charts: lightweight-charts panes in order indicators (own-pane ones), running P&L, news strip (a thin histogram at the bottom; hover shows the titles). The TradingView logo stays on (owner).
- Indicators are computed in TS (SMA, EMA, Bollinger, daily VWAP without volume, RSI, MACD, ATR). Drawings: line, ray, trend, zone (top/bottom lines; the library has no filled boxes), Fibonacci, text, risk/reward (entry/stop/target lines).
- Chart settings, indicators, favourite / recent symbols and drawings are saved as "ui." values in the journal database, so backups keep them.
- Symbol search lists every MT5 symbol (helper `symbols`), grouped by the broker's folders.
- Economic calendar page reads the stored feed; the feed has no "actual" figures.
- Daily journal: calendar days show up to 3 trade chips; a chip opens the day with that trade's review (the trade's own notes, playbook, rules, tags).
- "More apps by Abay Tools": GET https://abaytools.com/api/apps from Rust (links must be ours), cached in the window, built-in list offline; icons are the local brand files.
- Cloud backup: OAuth with PKCE and a 127.0.0.1 loopback; only the refresh token is stored (settings table). Google Drive uses the drive.file scope and its own folder; Dropbox one upload up to 150 MB. Client ids are compile-time (ABAY_GDRIVE_CLIENT_ID, ABAY_GDRIVE_CLIENT_SECRET, ABAY_DROPBOX_APP_KEY); without them the buttons say "coming soon".

## 2026-12-19: Trading Journal 1.0.5
- Trades: date periods filter by the day a trade closed (same rule as the calendar); opens on This month.
- Daily journal opens on the saved journals (days with anything written, or a reviewed trade). One Save button saves the day and the trade under review; opening another trade saves the current one first.
- Insights: the headline shows what the group really made, not the difference to the total.
- Challenge can follow an account (`challengeLink.ts`): positions of the same pair and direction opened within 5 minutes of the first are one row; a row is complete when all are closed; rows are ordered by last close. Broker suffixes are stripped to match pairs. Hand edits are stored per group and win over the account's result.
- Challenge rules are optional and versioned: a change applies to trades opened after it. A trade that breaks a rule still counts. The daily loss limit marks trades opened after the day's net result reached it. Max risk uses the stop or the actual loss, whichever is larger, with 5% slack for slippage, because MT5 keeps only the last stop.
- Completed rows (typed or automatic) are locked; Edit asks first.
- Help is offline (texts in en.json, `help.ts` maps pages to guides); the checklist on the dashboard ticks itself and can be hidden.
- Free version with several trading accounts (a plan ended): one stays active, the others are read-only, never deleted or hidden. Default is the oldest open account; the choice can change every 30 days. Enforced in Rust (`access.rs`); backtest accounts stay unlimited but can't sync from MT5.
- Challenge positions: 1 to 5 per trade, one target each. Every position gets the same lot, rounded down to 0.01 so the risk is never passed. Linked rows: TP1 is the position with the nearest target, then positions without a target by close time; extra positions count in the total and show as "+N more".
- Challenge columns can be dragged (pointer events; arrow keys too); the order is kept separately for the typed and linked tables. Old tp1/tp2 data is converted when loaded.

## 2026-12-22: Abay Audio Converter & Editor (product 5)
- New tool `audio` (in the All-in-One and as its own app "Abay Audio Converter & Editor", slug `audio-converter`, ffmpeg + ffprobe only). Free: 20 files a day; the vocal remover will be an AI feature (Pro and Lifetime, like the other AI features).
- Convert: MP3, M4A (AAC), WAV, FLAC, OGG (Vorbis), Opus and AIFF from anything ffmpeg reads, videos included. Bitrate 64-320 kbps for lossy formats (192 default); 16 or 24-bit for WAV/FLAC/AIFF; sample rate and mono/stereo can be kept or changed (Opus stays at 48 kHz).
- Tags (title, artist, album...) are copied by default; OGG/Opus keep tags on the audio stream, so they are read and written there. The cover picture is kept for MP3, M4A and FLAC (copied when JPEG/PNG, otherwise turned into PNG); OGG, Opus, WAV and AIFF drop it.
- Icon: magenta with waveform bars and the shared orange wave, rendered from SVG with headless Edge (no extra software).
- Audio editor (Edit tab): ffmpeg turns the opened file (audio or video, up to 2 hours) into a 32-bit float WAV in the temp folder `abay-audio-edit` (emptied on each open, at most two channels); the window reads it itself (no browser decoding, so the sample rate stays). Edits are plain array operations in `src/tools/audio/edit.ts`; undo keeps whole versions, oldest dropped past 1 GB. Speed (0.5x-2x, pitch kept) is ffmpeg `atempo` on the whole sound. Saving sends a 16-bit WAV to the app, which converts it with the converter's settings and the opened file's tags and cover: "<name> (edited).<ext>". Each save is one daily use on the free plan.
