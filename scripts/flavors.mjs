// Build flavors (spec §5): which engines each standalone app bundles and how it is named.
// Pure data + a pure function so it can be unit-tested; scripts/build-flavor.mjs writes the file.

/** Engines that are single-file sidecars (`externalBin`) vs. folders with their own libraries. */
const SIDECARS = ["ffmpeg", "ffprobe", "pandoc", "typst"];
const FOLDERS = ["qpdf", "pdfium", "tesseract", "whisper"];

/** Each app's icon set, made from assets/brand/png/icons-1024 with `tauri icon`. */
const ICON_FILES = ["32x32.png", "128x128.png", "128x128@2x.png", "icon.icns", "icon.ico"];

export const FLAVORS = {
  video: { name: "Abay Video Converter", slug: "video-converter", engines: ["ffmpeg", "ffprobe", "whisper"] }, // whisper: subtitles
  image: { name: "Abay Image Converter", slug: "image-converter", engines: ["ffmpeg"] }, // ffmpeg: HEIC input
  docs: { name: "Abay Document Converter", slug: "document-converter", engines: ["pandoc", "typst"] },
  pdf: { name: "Abay PDF Toolkit", slug: "pdf-toolkit", engines: ["qpdf", "pdfium", "tesseract"] },
  compress: { name: "Abay Video Compressor", slug: "video-compressor", engines: ["ffmpeg", "ffprobe"] },
  recorder: { name: "Abay Screen Recorder", slug: "screen-recorder", engines: ["ffmpeg", "ffprobe"] },
  screenshot: { name: "Abay Screenshot", slug: "screenshot", engines: ["ffmpeg", "tesseract"] }, // GIFs, screenshot → text
  audio: { name: "Abay Audio Converter & Editor", slug: "audio-converter", engines: ["ffmpeg", "ffprobe"] },
  journal: { name: "Abay Trading Journal", slug: "trading-journal", version: "1.0.5", engines: [], helpers: { "binaries/mt5/abay-mt5.exe": "abay-mt5.exe" } }, // not in the All-in-One bundle
};

/**
 * The `--config` overlay for one flavor. Tauri merges it into tauri.conf.json as a JSON merge
 * patch (RFC 7396): arrays are replaced, and `null` removes a key, which is how unused engine
 * folders are dropped from `resources`. `helpers: true` adds the flavor's helper programs.
 */
export function flavorConfig(flavor, base, { helpers = false } = {}) {
  const f = FLAVORS[flavor];
  if (!f) throw new Error(`Unknown flavor "${flavor}". Use one of: ${Object.keys(FLAVORS).join(", ")}`);
  const resources = {};
  for (const dir of FOLDERS) resources[`binaries/${dir}/`] = f.engines.includes(dir) ? `${dir}/` : null;
  // Helper programs (e.g. the journal's MT5 link) land next to the app's exe. Release builds only:
  // dev runs use the Python script instead.
  if (helpers) Object.assign(resources, f.helpers ?? {});
  return {
    // The journal is released on its own (tags journal-vX.Y.Z) with its own version number.
    ...(f.version ? { version: f.version } : {}),
    productName: f.name,
    mainBinaryName: `abay-${f.slug}`,
    identifier: `com.abaytools.${flavor}`,
    app: { windows: base.app.windows.map((w) => ({ ...w, title: f.name })) },
    bundle: {
      icon: ICON_FILES.map((i) => `icons/flavors/${flavor}/${i}`),
      externalBin: SIDECARS.filter((e) => f.engines.includes(e)).map((e) => `binaries/${e}`),
      // The downloaded setup file shows this app's icon (NSIS uses a generic one otherwise).
      windows: { nsis: { installerIcon: `icons/flavors/${flavor}/icon.ico` } },
      resources,
    },
    plugins: { updater: { endpoints: [`https://downloads.abaytools.com/${f.slug}/latest.json`] } },
  };
}
