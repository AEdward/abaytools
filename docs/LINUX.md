# Abay Tools on Linux

Supported: x86_64, Ubuntu 24.04+, Debian 13, Fedora 40+ (and other distributions with glibc 2.39+).
Packages from `release.yml`: AppImage (updates itself), `.deb`, `.rpm`, for every app.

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
  frames come through PipeWire. Screen or area only (no single windows). Scrolling capture needs X11.
- Sound: microphone and computer sound through PulseAudio or PipeWire (`parec`).
- Webcam overlay: any Video4Linux camera.

## Automatic checks (GitHub)
`linux-check.yml` on every push: engines start, lint/types/tests, clippy + Rust tests, an X11 recording
with computer sound under a virtual screen (Xvfb) and virtual sound card, and a test AppImage/.deb/.rpm
(debug licence key: never give it to customers) as a run artifact.

## Real-PC test (before Linux downloads go on the website)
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
