# Abay Tools on Linux

Supported: x86_64, Ubuntu 24.04+, Debian 13, Fedora 40+ (and other distributions with glibc 2.39+).
Packages from `release.yml`: AppImage (updates itself), `.deb`, `.rpm`, for the **All-in-One app only** (owner decision 2026-12-10: the 7 single apps are Windows only).

## What comes from the system
| Need | Ubuntu / Debian | Fedora | In the .deb/.rpm |
|---|---|---|---|
| OCR (Tesseract) | `tesseract-ocr` | `tesseract` | dependency |
| Sound in recordings (`parec`) | `pulseaudio-utils` | `pulseaudio-utils` | dependency |
| Scrolling capture (X11) | `xdotool` | `xdotool` | dependency |
| Watermark fonts (Latin + Amharic) | `fonts-dejavu-core fonts-sil-abyssinica` | `dejavu-sans-fonts sil-abyssinica-fonts` | dependency |
| Word / Excel / PowerPoint | LibreOffice from the software store | same | optional |

The AppImage does not install these: OCR, sound and scrolling capture explain what to install when missing.

## Screen recording
- **X11:** ffmpeg `x11grab`: screen, area or a window (recorded as its rectangle).
- **Wayland** (Ubuntu's default): the system's "share your screen" prompt appears once per recording;
  frames come through PipeWire. Screen or area only (no single windows). Scrolling capture asks once
  for pointer control (remote-desktop portal); keep the pointer over the page.
- Sound: microphone and computer sound through PulseAudio or PipeWire (`parec`).
- Webcam overlay: any Video4Linux camera.

## Automatic checks (GitHub): our Linux test bench
`linux-check.yml` on every push (Ubuntu 24.04 runner):
1. All engines start (ffmpeg, Pandoc, Typst, qpdf, PDFium, whisper, llama).
2. Lint, types, frontend tests, clippy and the Rust unit tests.
3. Real conversions with the Linux engines (`cargo test --features integration`): video, images,
   documents with LibreOffice, PDF tools, OCR, PDF to Excel/PowerPoint, PDF/A, the editor, spreadsheets.
4. On a virtual screen (Xvfb) with a virtual sound card and a test keyring: screen recording with
   computer sound, screenshots of every monitor, the licence keyring.
5. AppImage, .deb and .rpm are built; the .deb is installed and the app (and the AppImage) must
   still be running after 20 seconds. The packages are kept as a run artifact (debug licence key:
   never give them to customers).

Not covered by the robots: Wayland's permission dialogs (recording, scrolling capture) and how it
feels on a real screen (tray, shortcuts, real sound devices).

## If a Linux PC (or a VirtualBox Ubuntu) becomes available (optional)
On Ubuntu 24.04 (try both the default Wayland session and "Ubuntu on Xorg") and Fedora:
1. Install the `.deb` / `.rpm`; also start the AppImage. App opens, tray icon shows, autostart setting works.
2. Activate a licence; restart; still active (keyring). Deactivate.
3. Each converter: a few files each (video, image, document, PDF tools incl. OCR in English and Amharic, compressor).
4. LibreOffice: missing -> hint shows; install from the store -> "Check again" finds it; Word -> PDF works.
5. Recorder: screen, area, window (X11), with mic + computer sound, pause/resume, webcam, cursor ring; editor export.
6. Screenshot: region, window, full screen, shortcut, annotate, OCR, scrolling capture (X11).
7. AI (Pro): subtitles, background removal, blur faces, upscale (models download once).
8. Update: install an older AppImage, publish a newer release, the app offers the update.

## Snap
1. Run the `linux-stores` workflow with the release tag; download `abaytools-snap`.
2. Once: `snapcraft register abaytools` (free Ubuntu One account).
3. `snapcraft upload --release=stable abaytools_<version>_amd64.snap`.
4. Request auto-connection of `screencast-legacy`/`camera` in the Snap forum if store review asks.

## Flathub
1. Run `linux-stores`; install the `abaytools.flatpak` bundle on a test PC and repeat the real-PC test.
2. Fork `flathub/flathub`, branch `new-pr`, add `com.abaytools.suite.yml` + the metainfo file with
   `VERSION` and the `.deb` sha256 filled in (the .deb must be downloadable from abaytools.com).
3. Open the pull request; answer the reviewers (they check permissions and the metainfo).
   Proprietary apps are allowed; the `--filesystem=home` permission must be explained (users pick files anywhere).
