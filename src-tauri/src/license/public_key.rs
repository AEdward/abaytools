//! The license server's Ed25519 public key (base64, 32 bytes). The app never holds a private key.
//!
//! Release builds take the production key from `ABAY_LICENSE_PUBLIC_KEY` at compile time;
//! without it they fall back to the mock server's development key (build.rs warns).

/// Matches `mock-license-server/dev-private-key.pem`. Development only.
pub const DEV_PUBLIC_KEY: &str = "sqte8fhxQ9SHSrbng+lsnvStE9eUH3PivXGKUMubjZw=";

pub fn public_key_b64() -> &'static str {
    // A key pasted into the CI secret with a line break, spaces or quotes must still work.
    option_env!("ABAY_LICENSE_PUBLIC_KEY").unwrap_or(DEV_PUBLIC_KEY).trim().trim_matches(['"', '\''])
}
