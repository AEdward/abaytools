# Abay Tools: TODO

What is left to build, in order. Done phases (0–8) are in git history and `DECISIONS.md`.
Priority: 1) desktop app, 2) promotion website (subscriptions + downloads), 3) online version (last), mobile later.
Items marked **(decide)** need an answer from the owner first.

---

## Next up (from 2026-12-03)
- [x] Build an All-in-One **test** installer (built 2026-12-04, 155 MB, `src-tauri/target/release/bundle/nsis`). - [ ] Owner: install it and try the app. Test only: it uses the dev license key, never give it to customers.
- [x] Decided 2026-12-08: launch with all 8 installers (All-in-One + 7 standalone), on Windows and Mac; customers download any app on its own or in bundles.
- [ ] Real release `.exe` needs: the real license server (website), the 2 GitHub secrets + `DOWNLOAD_BASE_URL` (`docs/RELEASING.md`), download hosting; ideally a signing certificate.

---

## Pricing & monetization plan (from the plan PDF, 2026-12-07) — not built yet

Decided: every plan includes all 7 tools, the apps and the website; no paying per tool.
**Pending answers:** Lifetime cap (first 500 buyers or a time window); keep Telebirr/Chapa/crypto or Lemon Squeezy only.

### Plans (replace single-tool + bundle)
| | Free | Basic | Pro | Lifetime |
|---|---|---|---|---|
| Price | $0 | $4.99/mo, $39/yr | $12.99/mo, $79/yr | $149 once (limited) |
| Files per batch | 10 | 50 | Unlimited | Unlimited |
| File size | 500 MB | 2 GB | Unlimited | Unlimited |
| Recording length | 15 min | 60 min | Unlimited | Unlimited |
| Watermark on recordings | Yes | No | No | No |
| OCR pages per run | 10 | 100 | Unlimited | Unlimited |
| Parallel jobs | 1 | 2 | 4 | 4 |
| Hardware speed-up | No | Yes | Yes | Yes |
| Ads (website tool pages only) | Yes | No | No | No |
| Computers | - | 2 | 3 | 3 |
| AI features | No | No | Yes | Yes |
| Priority support | No | No | Yes | Yes |

- [x] **Desktop**: license gets a level (`tier`: basic / pro); Rust limits per level (Free / Basic / Pro); new Free numbers (10 files, 500 MB, 15 min, OCR 10); no watermark on compressed videos (recordings only); UI shows "Basic" / "Pro" / "Lifetime"; upgrade links to the pricing page.
- [x] **Website**: remove single-tool plans and upgrade credit; products Basic + Pro (monthly, yearly) + Lifetime; device limit per level (2 / 3); Basic → Pro upgrade with pro-rated credit.
- [x] **Website**: Lifetime counter and cap; stop selling when the cap is reached; existing keys keep working.
- [x] **Pricing page** as in the plan: headline "Free for everyday use. Pro when you need more."; Monthly / Yearly toggle (Yearly default, "Save" badge); cards Free · Basic · Pro (highlighted, "Most popular"); Lifetime banner; row with the 9 app logos; comparison table; FAQ (cancel anytime, Windows and Mac, files, refunds, offline); trust line.
- [x] **Automatic renewal** instead of manual: cancel anytime keeps access until the paid period ends; reminder emails become "renews on …" notices; "Manage subscription" link to the payment provider's portal.
- [x] **Refunds**: 14-day money-back (update refund page, terms, FAQ).
- [ ] **Payment provider**: Lemon Squeezy (or Paddle) as merchant of record, cards + PayPal, worldwide tax. Webhook `/webhooks/payments`: paid → create/extend license; renewal → move end date; cancellation → keep until period end; refund → revoke. **(integration)**
- [ ] Currency: show USD on our pages and let the provider's checkout localise; remove our exchange-rate code if Lemon Squeezy is chosen. **(decide with payments)**
- [x] **Teams** (later, months 6-12): $49 per seat per year, minimum 3 seats; one admin manages seats.

### Ads (final plan, 2026-12-07)
Ads are on the website only. The desktop apps stay completely ad-free: no ads and no ad panel. Free app users see the normal limits and an "Upgrade" button.
- [x] Ads only on **website tool pages**, at most 3 fixed slots per page:
  1. side panel (desktop screens only),
  2. banner below the tool,
  3. box on the "Converting…" / "Your file is ready" screen.
- [x] **No ads** on the homepage, pricing, checkout, account, legal or guide-index pages.
- [x] **Auto ads off**: no pop-ups, no full-screen ads, nothing opens on click; never over the upload/download buttons; no fake download buttons; pages stay fast (lazy-load slots, reserve their space so nothing jumps).
- [x] No ads for signed-in **Basic, Pro or Lifetime** users (slot component renders nothing).
- [ ] Apply to Google AdSense after launch (needs real content + privacy, about and contact pages); later Ezoic, then Mediavine/Raptive. **(integration)**
- [x] About page (AdSense asks for it).

### Online tools and Google growth
- [x] (157 pages, 2026-12-07) Online tools on the website that run in the browser (WebAssembly), files never uploaded: start with image convert/resize, PDF merge/split/compress, MP4→MP3, video compress.
- [x] One working page per conversion and task (e.g. `/mp4-to-mp3`, `/compress-video-for-discord`), generated from templates; 100+ at launch, 200-500 later.
- [x] Free online tools need no sign-up; Free limits apply; ads shown. **Online tools are for Free users; paying users are sent to the desktop app** (owner, 2026-12-07).
- [x] Word / Excel / PowerPoint → PDF pages point to the desktop app (no LibreOffice on the server).
- [x] Structured data (SoftwareApplication, FAQ, HowTo) on tool pages; sitemap includes every tool page.
- [x] Guides section (blog-style help articles), one or two a week.
- [ ] Google Search Console from day one. **(integration)**
- [ ] Free directory listings: AlternativeTo, Product Hunt, Softpedia, FileHippo, Uptodown, MajorGeeks. **(manual, after launch)**

### Later (from the plan's roadmap)
- [ ] Developer API (year 2+).
- [ ] Mobile apps (year 2+).
- [ ] Apple Developer account (~$99/year) for the signed Mac app.

---

## Phase 9: Screenshot & quick capture (background mode)

9a (done): tray, autostart, shortcuts, overlay, save/clipboard/preview, OCR text, Screenshot page.
9c (done): main window destroyed in background, shortcut-conflict notice, recorder area picker.
9b (done): annotate + blur, delay, colour picker, GIF, quick recording from a shortcut, free/paid split, configurable shortcuts.

Works without opening the app: Abay Tools runs in the system tray and listens for global shortcuts.

### Background / tray
- [x] Tray icon with menu: Screenshot (region / full / window), Screenshot → text, Start recording, Open Abay Tools, Settings, Quit.
- [x] Start with Windows (tauri autostart plugin): checkbox in first-run and Settings, on by default, easy to turn off.
- [x] Closing the window keeps the app in the tray (first time: a notice explains this). Quit from the tray exits fully.
- [x] In the background the main window is destroyed, not just hidden (target about 20–40 MB RAM); reopen it on demand.
- [x] Single instance: launching again focuses the running app instead of starting a second one.

### Global shortcuts
- [x] Defaults: option B. Ctrl+Shift+X screenshot (region/window/full chosen in the overlay), Ctrl+Shift+Alt+T screenshot → text. *(9a)*
  - Region screenshot · full screen · active window · screenshot → text (OCR) · start/stop recording · pause/resume recording.
- [x] Windows 11 takes PrtScn for the Snipping Tool by default: detect it, show a one-time guide with a button that opens the right Windows setting.
- [x] Conflict detection: if a shortcut is taken by another app, say so and let the user pick another.
- [x] All shortcuts can be changed in Settings.

### Region overlay (shared with the recorder)
- [x] Transparent full-screen overlay across all monitors: drag to select a region, Esc cancels.
- [x] Shows the size in pixels and a magnifier near the cursor for precise edges.
- [x] Click a window to select that window.
- [x] The recorder uses the same overlay for "Part of the screen" (replaces typing x/y/width/height).

### Screenshot
- [x] Capture region / full screen (each monitor or all) / active window. Native capture in Rust, without starting ffmpeg, so it is instant.
- [x] Save as PNG (default) or JPG to a "Screenshots" folder (setting), named `Screenshot <date time>.png`.
- [x] Always copy to the clipboard (paste straight into Telegram, Word, …).
- [x] Delayed capture: 3 / 5 / 10 s timer (for menus and pop-ups).
- [x] Corner preview after capture: Copy · Save as · Edit · Delete; disappears after a few seconds.

### Annotate editor
- [x] Arrow, rectangle, ellipse, line, free pen, highlighter, text, numbered steps.
- [x] Blur and pixelate (hide phone numbers, names, passwords).
- [x] Crop, undo/redo, colours and stroke width.
- [x] Save / Save as / Copy.

### Screenshot → text (OCR)
- [x] Shortcut → drag over any text on screen → recognised text copied to the clipboard.
- [x] English + Amharic (bundled Tesseract); language choice remembered.
- [x] Notification shows the first words and "Copied".

### Small extras
- [x] Colour picker: click anywhere, copy the colour as HEX/RGB.
- [x] Screen → GIF: short recording saved straight as an animated GIF.

### Quick recording (from the shortcut)
- [x] Shortcut → choose region / screen / window with the overlay → countdown → record, with no main window.
- [x] Small floating bar: timer, pause, stop (always on top, never itself recorded).
- [x] After stop: corner preview with Open in editor · Show in folder.

### Licensing (free vs paid)
- [x] Free: shortcuts, screenshots, delayed capture, colour picker, basic annotate (arrow, box, text).
- [x] Paid: screenshot → text (OCR), blur/pixelate and full annotate, recordings over 5 minutes, no watermark. **(decide the exact split)**
- [x] Enforce in Rust like the other limits.

### Privacy
- [x] Nothing is uploaded, ever. Say so in Settings and on the website.

### Out of scope for now
- Scrolling (long page) screenshots: hard to make reliable across apps; revisit later.

---

## Phase 10: Build flavors (was phase 9 in the spec)
- [x] `scripts/build-flavor.mjs <flavor>`: generated `tauri.<flavor>.conf.json` (name, identifier, icon, only the engines that flavor needs).
- [x] Standalone apps: Video Converter, Image Converter, Document Converter, PDF Toolkit, Video Compressor, Screen Recorder, and **Abay Screenshot** (new).
- [x] Each flavor bundles only its engines (e.g. PDF Toolkit: qpdf + PDFium + Tesseract, no ffmpeg).
- [x] Per-app icons (from assets/brand, generated with `tauri icon`).
- [x] Release workflow: builds all 8 apps (installer + `<slug>-latest.json` each) into one draft release.
- [x] Single-tool flavor: "Get all tools → Abay Tools" menu item.
- [x] Done when: the `compress` and `pdf` builds produce correctly named, smaller installers.

---

## Polish phase
- [x] **Settings screen**: output folder, theme (system/light/dark), parallel jobs, hardware encoding, shortcuts + screenshot options, start with Windows, LibreOffice, license, about. Gear icon + tray "Settings".
- [x] Auto-updater (Tauri updater, signed `latest.json`): checks on start (once a day) and from Settings; banner "Install and restart". Key + steps in `docs/RELEASING.md`. *(goes live once `latest.json` is hosted on abaytools.com)*
- [ ] Signed installers: Windows Authenticode, macOS Developer ID + notarisation (no "unknown publisher" warnings). **(decide: buy a certificate; options in `docs/RELEASING.md`)**
- [x] GitHub Actions release workflow (spec §10): tag `v*` → checks → Windows installer + updater files in a draft release; refuses to build without the production license key. *(needs the secrets from `docs/RELEASING.md`; macOS added after the macOS phase)*
- [x] Engine mirror on R2 (`engines/`, mirror-engines workflow; fetch-binaries tries it first) (2026-12-09)
- [x] Trim the Tesseract bundle: only the 26 DLLs tesseract.exe loads (about 46 MB less). `libtesseract` alone is 101 MB.
- [x] Friendly errors everywhere (one plain sentence; raw logs behind "Details" in job rows). Empty states: each tool already opens on its drop zone.
- [x] Accessibility pass (keyboard, focus, contrast): global focus ring, 3:1 input borders, dark-mode contrast, labelled progress bars, job results announced to screen readers, labelled tool navigation.

---

## macOS
- [ ] Pinned macOS builds of ffmpeg (LGPL) and Tesseract in `scripts/binaries.json`.
- [ ] Screen recording with ScreenCaptureKit (video + system audio + mic).
- [ ] Screen Recording and Microphone permission guide screens.
- [ ] Screenshots, overlay and tray on macOS (menu-bar icon).

---

## Document Converter without LibreOffice (2026-12-07)
- [x] A: one-click "Install LibreOffice for me" (official installer from download.documentfoundation.org, SHA-256 + Document Foundation signature checked, progress shown).
- [x] C: Word / ODT / RTF / Markdown / HTML / EPUB / TXT → PDF without LibreOffice via Pandoc + bundled Typst; Excel / PowerPoint / .doc still need LibreOffice.

## Feature ideas (after the above)

### Cheap wins (the engines already exist)
- [x] Merge videos (Video Converter): "Join all files into one", list order, fitted to the first clip, silence for clips without sound.
- [x] GIF maker: already covered by the Video Converter (GIF output with trim, size, fps; GIF input).
- [x] Burn subtitles (.srt/.ass/.vtt) into video (Video Converter), Amharic shows via the Windows Ebrima font.
- [x] Audio cutter + volume normalise: cutting = Video Converter trim to any audio format; new "Level the volume" option (loudnorm, -16 LUFS), also for joined files.
- [x] Batch watermark (text or logo, Amharic via Ebrima) + batch rename (`{name}`, `{n}`) in the Image Converter.
- [x] PDF page numbers and headers/footers (new "Page numbers" card).
- [x] PDF compress by lowering image DPI ("Also shrink images": 150/100/72 DPI, text untouched).
- [x] PDF Sign (uploaded signature image, preset positions) and text Watermark: spec items 9–10. Drag-to-place and drawn signatures: later.

### Bigger features
- [x] **Automatic subtitles** (Whisper speech-to-text, optional model download about 150–500 MB) → .srt or burned in. Headline feature. (2026-12-07)
- [x] Remove image background (small AI model, about 4.6 MB). (2026-12-07)
- [x] PDF form filling and simple text edits (2026-12-07).
- [x] Webcam overlay and text/title cards in the recorder (2026-12-07).

### Not planned
- YouTube/TikTok downloaders (legal risk, break often).
- A full video editor (the simple editor covers most needs).

---

## Parked from earlier phases
- [x] Image Converter: "Keep photo info" option (off by default; JPG/PNG/AVIF; orientation tag reset when rotated).
- [x] Recorder: cursor highlight ring (click-through window that follows the pointer); faster `ddagrab` capture on single-monitor PCs with automatic GDI fallback. **Check by hand:** ring shows in the video; 60 fps full-screen is smooth.
- [x] Document Converter: one LibreOffice profile kept in the cache folder; runs take turns. **Check by hand:** second DOCX→PDF takes seconds.

---

## Website: abaytools.com (promotion + subscriptions + downloads)

Goal: people find Abay All-in-One Tools, pay a subscription, download the desktop app and activate it.
Built after or alongside desktop polish; the desktop app cannot be sold without it.
**Repo: AEdward/abaytools-web (Laravel 12).** Done 2026-12-05: mockup of every page, USD prices + currency switcher, single tools + bundle, accounts, account pages, checkout (test payments), license API. Decisions in that repo's `docs/DECISIONS.md`.

### Public pages
- [x] Home: what Abay All-in-One Tools does, screenshots/video, "Download free" + "See pricing".
- [x] One page per tool (Video, Image, Docs, PDF, Compressor, Recorder, Screenshot), good for Google search.
- [~] (replaced by the 2026-12-07 pricing plan) Pricing: one subscription for every tool, 1 / 3 / 6 / 12 months; free version limits explained.
- [x] Download page: Windows installer (macOS when ready), version, system requirements, changelog.
- [x] FAQ, contact/support, privacy policy ("your files never leave your PC"), terms, refund policy.

### Account
- [x] Sign up / log in (email + password; phone/OTP optional).
- [x] Dashboard: subscription status and end date, license key (copy), renew/upgrade.
- [x] Devices: list computers using the key, remove one (frees a slot; app's "manage devices" link points here).
- [x] Invoices/receipts.

### Payments
- [~] (replaced by the 2026-12-07 pricing plan) Ethiopian payments: Telebirr and/or Chapa **(decide)**; card later if needed.
- [~] (replaced by the 2026-12-07 pricing plan) Buy and renew for 1/3/6/12 months; renewal extends the same key (the app picks it up automatically).
- [x] Payment webhook → create/extend subscription → email the license key.
- [x] Reminder emails before the subscription ends.

### License server (real version of `mock-license-server/`)
- [x] Same API as the mock: `POST /api/activate`, `/api/validate`, `/api/deactivate`, same JSON and error codes (spec §7).
- [x] Ed25519 signing (code done; **create the production key at deploy:** `php artisan abay:license-keygen`) with the production private key (kept secret on the server); the public key goes into release builds via `ABAY_LICENSE_PUBLIC_KEY`.
- [x] License JSON: `app: "allinone"`, `plan: 1m|3m|6m|1y`, `products: ["*"]`, `expires_at`, `device_id`, `issued_at`, `validate_after` (+7 days).
- [x] 2 devices per subscription; revoke (refunds/abuse).
- [x] Rate limiting, HTTPS only, logs without personal file data.

### Activation: key AND account sign-in (both)
- [x] App: "Sign in" tab (email + password) and "License key" tab in the License dialog. *(built, works with the mock server)*
- [x] Server: `POST /api/login` {email, password, device_id, device_name, app_version, flavor}: finds the account's active subscription, applies the device limit, returns the same signed license as activate. Errors: `invalid_credentials` (401), `no_subscription` (404), plus the activate errors.
- [x] Every subscription has exactly one license key (shown in the account, emailed after payment).
- [x] "Forgot password" page at `/forgot-password` (the app links to it).
- [x] Login rate limiting / lockout against password guessing.

### Renewal
- [x] Renewal rule: renew **before** the end, so the new time is added on top of the current end date (no days lost); renew **after** the end, so the new period starts from the payment date.
- [x] Any length can be chosen when renewing (e.g. 1 month, then 1 year).
- [x] Renewal keeps the **same key**; the app picks it up at startup or via "Check my subscription".
- [x] `/api/validate` on an ended, not-renewed key answers `expired` (the app keeps showing "ended" and keeps the key for later).
- [x] Reminder emails 7 days, 3 days and 1 day before the end and on the end day, each with a Renew link.
- [~] (replaced by the 2026-12-07 pricing plan) Manual renewal (Telebirr/Chapa have no reliable automatic monthly charging); automatic renewal only if card payments are added later.
- [~] (replaced by the 2026-12-07 pricing plan) Longer plans cheaper per month (e.g. 3 months = pay 2.5, 1 year = pay 9-10). **(decide prices)**
- [x] App: "Check my subscription" button, "subscription ended" state in the dialog + banner with Renew, 7-day reminder. *(built)*

### Multiple products (future apps)
- [x] Database built as **products → plans → subscriptions** from day one (not hard-wired to one product); adding a product = adding a row.
- [ ] Separate subscription per product: each has its own pricing page, plans, prices and license key (license `app` field, e.g. `allinone`, `invoice`); an app only accepts its own product's license.
- [ ] One account holds many subscriptions; dashboard lists each product (Active until … / Buy / Renew); sign-in in any app returns that app's license.
- [ ] **Later, once there are 2+ products:** a bundle subscription that unlocks every product, cheaper than buying them separately.

### Admin
- [x] Customers, subscriptions, payments, licenses, devices; manual extend/revoke; simple sales stats.

### Downloads & updates
- [ ] Host installers (and the auto-updater's `latest.json` + signatures) on the website or a storage bucket.

### Decisions needed **(decide)**
- [x] Stack: Laravel (as the spec says) or another.
- [x] Hosting: **Yegara cPanel** (decided 2026-12-09, account ready).
- [x] Payments: card, crypto (USD), Telebirr + Chapa (ETB). **(decide: which card and crypto providers)**
- [~] (replaced by the 2026-12-07 pricing plan) Prices: set in USD; single tool + bundle (samples $3.99/$35.99 and $7.99–$71.99). **(decide final numbers)**
- [x] Separate repository: `AEdward/abaytools-web`.

---

## Online version (last)
- [~] (replaced by the 2026-12-07 pricing plan) Browser tools on abaytools.com, mostly running in the browser (WebAssembly), so files are not uploaded and server cost stays near zero.
- [~] (replaced by the 2026-12-07 pricing plan) First PDF + image tools, then OCR, then light video; DOCX→PDF would need a server.
- [~] (replaced by the 2026-12-07 pricing plan) Free with limits; the same subscription removes the limits; every page promotes the desktop app.

## Mobile app (later, not planned yet)
- Separate product (e.g. "Abay Scan & PDF"): camera scan → PDF, OCR from photos, image/PDF tools, video compress for Telegram. Android first; Flutter or React Native.

## Competitor gaps (2026-12-08)
- [x] PDF to Word / ODT / RTF / text (LibreOffice)
- [x] Image crop, rotate, flip
- [x] AV1 in Video Converter and Compressor
- [x] PDF: redact, repair, crop pages, compare
- [x] Scrolling capture (Windows)
- [x] Free recording length: **keep 15 minutes** (decided 2026-12-09)
- [x] PDF to Excel (simple tables): XLSX / ODS / CSV, one sheet per page, numbers as numbers (built 2026-12-09, no LibreOffice)
- [x] PDF to PowerPoint (simple): one slide per page as a picture (built 2026-12-09)
- [x] PDF editor: pictures, rectangles, ellipses, lines, highlights in "Fill & edit" (2026-12-09)
- [x] PDF/A-2b (archive): pages as 200 DPI pictures + invisible text layer, via Typst (2026-12-09)
- [x] AI summary + translate (Pro): llama.cpp b13098 + Qwen2.5 1.5B Instruct Q4 (1.1 GB, downloaded once) (2026-12-09)

## Next products (decided 2026-12-09)
- [ ] **Abay Audio Converter & Editor** (next product): MP3/M4A/WAV/FLAC/OGG/Opus/AAC conversion, waveform editor (trim, cut, fade in/out, join, volume, speed, normalise), ringtone maker; **Vocal Remover** as its Pro AI feature (separate voice and music, on-device model downloaded on first use)
- [ ] **Abay Background Remover** as its own small app (reuses the Image Converter's AI): bulk folders, new background colour/image, transparent PNG
- [ ] Website free online tools (search traffic): **QR & Barcode generator**, **Favicon & Icon maker**
- [x] **Spreadsheets in the Document Converter**: CSV / TSV / XLSX / XLS / ODS -> XLSX / ODS / CSV / PDF (built-in; PDF uses LibreOffice when installed, else Typst tables) (2026-12-09)
- [ ] **Abay eBook Converter** later: EPUB and PDF first; MOBI/AZW3 only after the engine licence question is settled (Calibre is GPL)
- [ ] Skipped: Font Converter

## Linux version (decided 2026-12-09: before Mac, no extra cost)
Testing: no Linux PC, so the GitHub `linux-check` workflow is the test bench (real conversions, X11 recording with sound, screenshots, keyring, packages installed and started). Manual testing dropped from this list (2026-12-09, owner).
Order: Windows launch -> **Linux** -> Mac.
- [x] **Stage 1 + 2 built 2026-12-09** (code, packaging, CI). Engines pinned for x86_64-unknown-linux-gnu (ffmpeg LGPL static, Pandoc, Typst, qpdf + its .so files, PDFium, tessdata); whisper.cpp compiled from pinned source (`scripts/build-whisper-linux.sh`); Tesseract from the system (package dependency); keyring via Secret Service; LibreOffice found in distro/opt/Snap/Flatpak paths with a "use your software store" hint; AppImage (self-updating) + .deb + .rpm in `release.yml`, update feeds merged per app; `linux-check.yml` builds a test bundle on every push.
- [x] Recorder on X11: x11grab (screen, region, window as its rectangle), webcam via v4l2, mic + computer sound via `parec` (PulseAudio/PipeWire); scrolling capture via xdotool.
- [x] Automatic X11 test in CI (virtual screen + virtual sound card): recording with computer sound.
- [x] Wayland recording through the screen-share portal (xcap + PipeWire frames into ffmpeg); screen or area.
- [x] Linux cursor highlight ring (X11 pointer position).
- [x] Flathub manifest + metainfo and Snap `snapcraft.yaml` (`packaging/`), `linux-stores` workflow builds both; steps in `docs/LINUX.md`.
- [x] Website: Linux downloads (AppImage/.deb/.rpm) behind `ABAY_LINUX_DOWNLOADS=true`.
- [ ] When ready: set `ABAY_LINUX_DOWNLOADS=true` on the website; submit Snap + Flathub (needs the .deb on abaytools.com). **(manual)**
- [x] Scrolling capture on Wayland: scroll steps through the remote-desktop portal (system asks once; pointer stays over the page) (2026-12-09)
- [ ] Single-window recording on Wayland: needs our own PipeWire reader for a portal *window* stream (xcap records monitors only). Screen and area work.

## Growth and trust (decided 2026-12-09)
Priority order: product quality and trust -> app stores and download sites -> reviews and Product Hunt -> referral/affiliate -> communities, YouTube, partnerships -> analytics.
- [ ] **Microsoft Store** listing (free for individuals; trusted; no SmartScreen warning without buying a certificate) — best quick win
- [ ] **winget** and **Chocolatey** packages: files generated per release by publish-r2 (2026-12-09); submit by hand (docs/RELEASING.md)
- [ ] **Download sites**: Softpedia, Uptodown, MajorGeeks, FileHorse (+ AlternativeTo)
- [ ] **Flathub** and **Snap** (with the Linux version); Mac App Store + Homebrew later (with Mac)
- [ ] **VirusTotal**: scan each installer, link the clean result on the download page
- [x] **Review request**: once, after 5 successful jobs (Trustpilot) (2026-12-09); add G2/Capterra/Product Hunt links when listed
- [x] **In-app "What's new"** after each update (notes in en.json `changelog`) (2026-12-09)
- [x] **Opt-in crash/error reports** (off by default; paths, names and e-mails removed; admin → App crash reports) (2026-12-09)
- [x] **Education plan**: abaytools.com/education, 50% single-use code sent to a school email (2026-12-09)
- [ ] **Free Pro licences for reviewers** (bloggers/YouTubers) — possible today from admin
- [ ] **Affiliate program** via Paddle (our partner codes already track sales)
- [ ] **Product Hunt** launch per major tool; **YouTube tutorials** (faceless channels); helpful answers on Reddit/Quora
- [ ] **Paraiba Technology business clients**: Teams licences
- [ ] **Owner**: company + bank set up to receive international payouts (Paddle, AdSense)
- Adjusted: no upload "share links" (breaks "files never leave your computer"); browser extension later; Lemon Squeezy not needed (Paddle chosen)


## Vision (owner, 2026-12-11): one subscription, hundreds of tools, in categories
Abay Tools becomes the place for the tools people need in every area. One subscription (Basic/Pro/Lifetime,
license products "*") unlocks every tool in every category; new tools join automatically.
- Categories (names to be decided): Files & Media (the 7 apps + online converters/makers, done), Productivity
  (To Do, Notes, Transcribe, PDF Editor), Writing & Text, Calculators, Traders, Content Creators, and more.
- Form per product: a desktop app where it is needed (big, offline or file-heavy tools), web-only for others
  (simple tools such as many calculators and text tools). Decided product by product.
- [ ] **Website redesign for all categories** (not only Files & Media):
  - [ ] New information architecture: a catalogue with the 6 category pages (Files & Media, Productivity, Writing & Text, Calculators, Trading & Investing, Content Creators), each listing its apps and web tools; "Coming soon" for planned ones.
  - [ ] Homepage: "Hundreds of tools, one subscription" message, category cards, featured apps, search across every tool.
  - [ ] Navigation: Tools menu grouped by category (desktop mega-menu, mobile accordion); search in the header.
  - [ ] URLs: /files-media, /productivity, /writing, /calculators, /trading, /creators (keep today's tool and converter URLs working; redirects where pages move).
  - [ ] Pricing page: one subscription unlocks every category; what is free vs paid per category.
  - [ ] Download page: every desktop app by category (All-in-One for Files & Media, standalone apps like Abay To Do).
  - [ ] Tool page template shared by all web tools (calculator, text tool, maker) with how-to, FAQ and related tools from the same category.
  - [ ] SEO: sitemap and schema per category, OG images per category, internal links between categories.
  - [ ] Admin: categories manageable (name, order, icon, description) so new tools appear without code changes where possible.
- [ ] All-in-One app: hub that lists tools by category (opens built-in tools, links web-only ones).
- [ ] Open questions for the owner: free tools with daily limits in every category?; which category comes right after Abay To Do?

### Categories and products (owner's focus 2026-12-11: these 6, in this order; names can still change)
App = desktop app (offline, files, Pro features). Web = runs in the browser on abaytools.com (also listed in the app hub).

**1. Files & Media** (exists)
- [x] App: Video Converter, Image Converter, Document Converter, PDF Toolkit, Video Compressor, Screen Recorder, Screenshot (All-in-One)
- [x] Web: 200+ online converters, QR code, barcode and favicon makers
- [ ] App: Abay PDF Editor (Acrobat alternative)
- [ ] App: Abay Audio Converter & Editor (+ Vocal Remover, Pro)
- [ ] App: Abay Background Remover
- [ ] App: Abay eBook Converter (later)

**2. Productivity**
- [ ] App + web: Abay To Do (spec docs/ABAY_TODO_SPEC.md)
- [ ] App + web: Abay Notes (Evernote alternative)
- [ ] App: Abay Transcribe (audio/video to text, Whisper)
- [ ] Web: Pomodoro timer, world clock / time-zone planner, countdown

**3. Writing & Text** (mostly web)
- [ ] Web: word and character counter, case converter, text compare (diff), find and replace, remove duplicates/line breaks, lorem ipsum
- [ ] Web: readability score, reading time
- [ ] App (Pro, AI on the computer): rewrite and grammar, summarise, translate

**4. Calculators** (one app)
- [ ] App: Abay Calculator (standalone): percentage, loan and mortgage, VAT and sales tax in one app

**5. Trading & Investing**
- [ ] Web: position size, risk/reward, pip value, lot size, compounding, margin
- [ ] Web: trading session clock (Sydney, Tokyo, London, New York in local time)
- [ ] App: Abay Trading Journal (trades, screenshots, stats) - later

**6. Content Creators**
- [ ] Web: YouTube thumbnail maker, social media image sizes, teleprompter
- [ ] App: auto subtitles / captions (Whisper) for videos
- [ ] App: audio clean-up for voice (noise, levels)
- [ ] Web / AI: title, description and hashtag helper

### Later categories (after the 6 above)
**Business & Money**
- [ ] Web: invoice, receipt and quotation makers (PDF)
- [ ] Web: profit margin, markup, break-even, payslip
- [ ] App: Abay Invoices (customers, invoice history, reminders) - later

**Developers**
- [ ] Web: JSON formatter/validator, Base64, URL encode/decode, hash (MD5/SHA), UUID, JWT decoder
- [ ] Web: regex tester, cron explainer, colour converter, CSS/JS/HTML minify, timestamp converter

**Design & Images**
- [ ] Web: colour palette from an image, image cropper, collage maker, meme maker, photo EXIF/location remover

**Security & Privacy**
- [ ] Web: password generator, password strength check, file hash check
- [ ] App: encrypt/decrypt files and folders - later


1. **Abay To Do**: Microsoft To Do retirement gives a clear deadline and lots of searches (section below).
2. **Abay Notes**: Evernote alternative (its prices keep rising); pairs with To Do so people open Abay every day. Spec to come.
3. **Abay Transcribe**: audio/video to text with the Whisper engine we already ship (recorder captions); replaces monthly transcription subscriptions. Spec to come.
4. **Abay PDF Editor**: Acrobat alternative, highest value per user; builds on the PDF Toolkit's Fill & edit, sign, OCR and PDF/A. Spec to come.
5. **Abay Audio Converter & Editor**: MP3/M4A/WAV/FLAC/OGG/Opus/AAC conversion, waveform editor (trim, cut, fade, join, volume, speed, normalise), ringtone maker; **Vocal Remover** as its Pro AI feature (details under "Next products").
6. **Abay Background Remover**: own small app reusing the Image Converter's AI (bulk folders, new background, transparent PNG).
7. **Abay eBook Converter** (later): EPUB and PDF first; MOBI/AZW3 only after the Calibre (GPL) licence question is settled.

## Abay Trading Journal: next build (owner, 2026-12-15; build 2026-12-16)
- [ ] 1. Backup to the cloud with one button: connect Google Drive (and another, e.g. OneDrive/Dropbox) and upload the backup .zip directly (OAuth sign-in; needs an app registration with Google; keep "any folder" too).
- [ ] 2. News markers at the bottom of the chart (a strip under the candles / time axis), not on the candles.
- [ ] 3. Symbol search box like TradingView: type to search the broker's MT5 symbols (needs a helper `symbols` command), recent and favourite symbols.
- [ ] 4. Chart settings: auto fit, reset scale, log / percent scale, lock scale, show grid, crosshair mode, candle colours; remembered per user.
- [ ] 5. Indicators on the chart (moving averages, EMA, RSI, MACD, Bollinger, VWAP, ATR...) and more drawing tools (rectangle, text, ray, channel, risk/reward box), editable and deletable.
- [ ] 6. Daily journal: click a trade from the calendar day; its result fills the daily journal by itself; then add notes and pick the playbook used.
- [ ] 7. Economic calendar page: list by day and week, impact and currency filters, forecast / previous / actual, times in the user's time zone (from the news feed already stored).
- [ ] 8. "More apps by Abay Tools" in every downloadable app (made by Paraiba Technology): list all Abay apps with download links to abaytools.com, kept up to date from the website (no app update needed when a new app comes out).

## Abay To Do (decided 2026-12-10; spec: docs/ABAY_TODO_SPEC.md)
Microsoft To Do replacement with full parity (every F-ID in spec Section 4 required for v1.0, all free).
Standalone flavor `todo` in this repo, NOT in the All-in-One bundle. Desktop first; mobile later (React Native).
- [ ] Phase 0: `todo` flavor (own window, icon, name "Abay To Do", own updater feed), design tokens, CI; opens on Windows/Linux/Mac.
- [ ] Phase 1: local SQLite DB; lists, groups, tasks, steps, notes offline (F-2, F-3, F-4, F-5).
- [ ] Phase 2: due dates, reminders, repeat, OS notifications offline (F-6).
- [ ] Phase 3: My Day + suggestions, smart lists, sort/group/search, settings, shortcuts (F-7, F-8, F-9, 4.15, 4.16).
- [ ] Phase 4: accounts, sync engine (website /api/todo/v1), web app (F-1).
- [ ] Phase 5: sharing, assignment, realtime, attachments, categories (F-10, F-11, F-13).
- [ ] Phase 6: import/export, Microsoft Graph, email-to-task, calendar feed, NL dates, hashtags, grocery, print/email (4.12, F-14, F-4.12–4.14, F-2.7–2.9).
- [ ] Phase 7: accessibility, polish, parity audit (docs/PARITY.md at 100%).
- [ ] Later: mobile apps in React Native (v1.1), widgets, share sheet, watch (v1.2).

## Abay Notes (product 2, after Abay To Do)
Evernote alternative: offline-first notes that pair with Abay To Do.
- [ ] Spec (owner's PDF, or a draft for the owner to approve): features, Evernote importer (.enex), sync, free vs Pro.
- [ ] Decide: standalone flavor like To Do (likely, sharing To Do's sync engine and accounts).
- [ ] Build phase by phase from the spec.

## Abay Transcribe (product 3)
Audio and video to text, on the computer, with the Whisper engine already shipped (recorder captions).
- [ ] Spec: formats in/out (TXT, SRT, VTT, DOCX), languages, speaker labels, long files, free vs Pro limits.
- [ ] Decide: standalone flavor; also offered inside the All-in-One?
- [ ] Build phase by phase from the spec.

## Abay PDF Editor (product 4)
Acrobat alternative, building on the PDF Toolkit (Fill & edit, sign, OCR, PDF/A, PDF to Word/Excel/PowerPoint).
- [ ] Spec: edit existing text and images, pages, forms, comments/annotations, redaction, compare, free vs Pro.
- [ ] Decide: standalone flavor; how it relates to the PDF Toolkit inside the All-in-One.
- [ ] Build phase by phase from the spec.
