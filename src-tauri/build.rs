fn main() {
    // Sidecars are named `<name>-<target-triple>`; engines/sidecar.rs needs the triple at runtime.
    println!("cargo:rustc-env=ABAY_TARGET_TRIPLE={}", std::env::var("TARGET").unwrap());
    // Rebuild when icons change: the window/tray/exe icons are embedded at compile time.
    println!("cargo:rerun-if-changed=icons");
    // Build flavor (spec §5), read with option_env! in src/flavor.rs.
    println!("cargo:rerun-if-env-changed=ABAY_FLAVOR");
    // Release builds must embed the production license key (see src/license/public_key.rs).
    println!("cargo:rerun-if-env-changed=ABAY_LICENSE_PUBLIC_KEY");
    if std::env::var("PROFILE").as_deref() == Ok("release") && std::env::var("ABAY_LICENSE_PUBLIC_KEY").is_err() {
        println!("cargo:warning=ABAY_LICENSE_PUBLIC_KEY is not set: this release build trusts the mock server DEV key. Do not ship it.");
    }
    // A "production" key that is really the dev key would trust licenses anyone can sign.
    if std::env::var("ABAY_LICENSE_PUBLIC_KEY").is_ok_and(|k| k.trim() == "sqte8fhxQ9SHSrbng+lsnvStE9eUH3PivXGKUMubjZw=") {
        panic!("ABAY_LICENSE_PUBLIC_KEY is the development key; set the production key");
    }
    tauri_build::build()
}
