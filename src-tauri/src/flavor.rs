//! Build flavor (spec §5): the full suite or one standalone tool, set by `ABAY_FLAVOR` at
//! build time (scripts/build-flavor.mjs). The license is the same in every flavor.

/// `suite`, or a tool id such as `pdf` or `compress`.
pub const FLAVOR: &str = match option_env!("ABAY_FLAVOR") {
    Some(f) => f,
    None => "suite",
};

/// Tray icon, global shortcuts, start-with-Windows and "keep running when closed" only make
/// sense where the Screenshot tool lives. Other standalone apps quit when their window closes.
pub fn background_mode() -> bool {
    matches!(FLAVOR, "suite" | "screenshot")
}

/// The Screen Recorder page exists only in the suite and the Recorder app.
pub fn has_recorder_page() -> bool {
    matches!(FLAVOR, "suite" | "recorder")
}

#[cfg(test)]
mod tests {
    #[test]
    fn default_build_is_the_suite_with_background_mode() {
        if option_env!("ABAY_FLAVOR").is_none() {
            assert_eq!(super::FLAVOR, "suite");
            assert!(super::background_mode());
            assert!(super::has_recorder_page());
        }
    }
}
