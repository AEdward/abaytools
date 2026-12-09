// Writes the winget and Chocolatey package files for one release of Abay All-in-One Tools.
//   node scripts/store-manifests.mjs <version> <installer.exe> [out-dir]
// The installer address is the stable R2 link; the SHA-256 pins this exact version.
// Submitting: docs/RELEASING.md, "winget and Chocolatey".
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const PACKAGE = {
  wingetId: "AbayTools.AllInOne",
  chocoId: "abay-all-in-one",
  name: "Abay All-in-One Tools",
  publisher: "Abay Tools",
  url: "https://abaytools.com",
  installer: "https://downloads.abaytools.com/all-in-one/abay-all-in-one_x64-setup.exe",
  summary: "Convert, compress and record files offline: video, images, documents, PDF, screen recording and screenshots.",
  license: "Proprietary (free version included)",
  licenseUrl: "https://abaytools.com/terms",
  tags: ["converter", "pdf", "video", "screen-recorder", "screenshot", "offline"],
};

/** The three winget manifest files (manifest schema 1.6). Pure. */
export function wingetManifests(version, sha256, p = PACKAGE) {
  const head = (type) => `# Created by scripts/store-manifests.mjs\nPackageIdentifier: ${p.wingetId}\nPackageVersion: ${version}\n`;
  const tail = (type) => `ManifestType: ${type}\nManifestVersion: 1.6.0\n`;
  return {
    [`${p.wingetId}.yaml`]: `${head()}DefaultLocale: en-US\n${tail("version")}`,
    [`${p.wingetId}.installer.yaml`]:
      `${head()}InstallerType: nullsoft\nScope: user\nInstallModes:\n  - silent\n  - silentWithProgress\nUpgradeBehavior: install\nInstallers:\n  - Architecture: x64\n    InstallerUrl: ${p.installer}\n    InstallerSha256: ${sha256.toUpperCase()}\n${tail("installer")}`,
    [`${p.wingetId}.locale.en-US.yaml`]:
      `${head()}PackageLocale: en-US\nPublisher: ${p.publisher}\nPublisherUrl: ${p.url}\nPackageName: ${p.name}\nPackageUrl: ${p.url}\nLicense: ${p.license}\nLicenseUrl: ${p.licenseUrl}\nShortDescription: ${p.summary}\nTags:\n${p.tags.map((t) => `  - ${t}`).join("\n")}\n${tail("defaultLocale")}`,
  };
}

const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Chocolatey package source: the .nuspec and the install script. Pure. */
export function chocolateyFiles(version, sha256, p = PACKAGE) {
  return {
    [`${p.chocoId}.nuspec`]: `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://schemas.microsoft.com/packaging/2015/06/nuspec.xsd">
  <metadata>
    <id>${p.chocoId}</id>
    <version>${version}</version>
    <title>${xml(p.name)}</title>
    <authors>${xml(p.publisher)}</authors>
    <projectUrl>${p.url}</projectUrl>
    <licenseUrl>${p.licenseUrl}</licenseUrl>
    <requireLicenseAcceptance>false</requireLicenseAcceptance>
    <summary>${xml(p.summary)}</summary>
    <description>${xml(p.summary)} Your files never leave your computer. Free version included; Pro unlocks AI features.</description>
    <tags>${p.tags.join(" ")}</tags>
  </metadata>
  <files>
    <file src="tools\\**" target="tools" />
  </files>
</package>
`,
    "tools/chocolateyinstall.ps1": `$ErrorActionPreference = 'Stop'
# The installer is checked against this SHA-256 before it runs.
$packageArgs = @{
  packageName    = '${p.chocoId}'
  fileType       = 'exe'
  url64bit       = '${p.installer}'
  checksum64     = '${sha256}'
  checksumType64 = 'sha256'
  silentArgs     = '/S'
  validExitCodes = @(0)
}
Install-ChocolateyPackage @packageArgs
`,
  };
}

function main() {
  const [version, exe, out = "store-manifests"] = process.argv.slice(2);
  if (!version || !exe) throw new Error("usage: store-manifests.mjs <version> <installer.exe> [out-dir]");
  const v = version.replace(/^v/, "");
  const sha = createHash("sha256").update(readFileSync(exe)).digest("hex");
  const files = {
    ...Object.fromEntries(Object.entries(wingetManifests(v, sha)).map(([n, c]) => [join("winget", n), c])),
    ...Object.fromEntries(Object.entries(chocolateyFiles(v, sha)).map(([n, c]) => [join("chocolatey", n), c])),
  };
  for (const [name, content] of Object.entries(files)) {
    const path = join(out, name);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, content);
    console.log(path);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
