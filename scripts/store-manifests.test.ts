import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs build script without types
import { chocolateyFiles, wingetManifests } from "./store-manifests.mjs";

describe("winget and Chocolatey files", () => {
  it("pin the version and the installer checksum", () => {
    const w = wingetManifests("0.2.0", "abcdef");
    expect(Object.keys(w)).toEqual(["AbayTools.AllInOne.yaml", "AbayTools.AllInOne.installer.yaml", "AbayTools.AllInOne.locale.en-US.yaml"]);
    const inst = w["AbayTools.AllInOne.installer.yaml"];
    expect(inst).toContain("PackageVersion: 0.2.0");
    expect(inst).toContain("InstallerType: nullsoft");
    expect(inst).toContain("InstallerSha256: ABCDEF");
    expect(inst).toContain("downloads.abaytools.com/all-in-one/abay-all-in-one_x64-setup.exe");
    const c = chocolateyFiles("0.2.0", "abcdef");
    expect(c["abay-all-in-one.nuspec"]).toContain("<version>0.2.0</version>");
    expect(c["tools/chocolateyinstall.ps1"]).toContain("checksum64     = 'abcdef'");
    expect(c["tools/chocolateyinstall.ps1"]).toContain("silentArgs     = '/S'");
  });
});
