// Build flavors (spec §5): which engines each standalone app bundles and how it is named.
// Pure data + a pure function so it can be unit-tested; scripts/build-flavor.mjs writes the file.

/** Engines that are single-file sidecars (`externalBin`) vs. folders with their own libraries. */
const SIDECARS = ["ffmpeg", "ffprobe", "pandoc"];
const FOLDERS = ["qpdf", "pdfium", "tesseract"];

export const FLAVORS = {
  video: { name: "Abay Video Converter", slug: "video-converter", engines: ["ffmpeg", "ffprobe"] },
  image: { name: "Abay Image Converter", slug: "image-converter", engines: ["ffmpeg"] }, // ffmpeg: HEIC input
  docs: { name: "Abay Document Converter", slug: "document-converter", engines: ["pandoc"] },
  pdf: { name: "Abay PDF Toolkit", slug: "pdf-toolkit", engines: ["qpdf", "pdfium", "tesseract"] },
  compress: { name: "Abay Video Compressor", slug: "video-compressor", engines: ["ffmpeg", "ffprobe"] },
  recorder: { name: "Abay Screen Recorder", slug: "screen-recorder", engines: ["ffmpeg", "ffprobe"] },
  screenshot: { name: "Abay Screenshot", slug: "screenshot", engines: ["ffmpeg", "tesseract"] }, // GIFs, screenshot → text
};

/**
 * The `--config` overlay for one flavor. Tauri merges it into tauri.conf.json as a JSON merge
 * patch (RFC 7396): arrays are replaced, and `null` removes a key, which is how unused engine
 * folders are dropped from `resources`.
 */
export function flavorConfig(flavor, base) {
  const f = FLAVORS[flavor];
  if (!f) throw new Error(`Unknown flavor "${flavor}". Use one of: ${Object.keys(FLAVORS).join(", ")}`);
  const resources = {};
  for (const dir of FOLDERS) resources[`binaries/${dir}/`] = f.engines.includes(dir) ? `${dir}/` : null;
  return {
    productName: f.name,
    mainBinaryName: `abay-${f.slug}`,
    identifier: `com.abaytools.${flavor}`,
    app: { windows: base.app.windows.map((w) => ({ ...w, title: f.name })) },
    bundle: {
      externalBin: SIDECARS.filter((e) => f.engines.includes(e)).map((e) => `binaries/${e}`),
      resources,
    },
    plugins: { updater: { endpoints: [`https://abaytools.com/downloads/${f.slug}/latest.json`] } },
  };
}
