fn main() {
    // Sidecars are named `<name>-<target-triple>`; engines/sidecar.rs needs the triple at runtime.
    println!("cargo:rustc-env=ABAY_TARGET_TRIPLE={}", std::env::var("TARGET").unwrap());
    tauri_build::build()
}
