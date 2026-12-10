use super::*;
use ed25519_dalek::{Signer, SigningKey};

const DEVICE: &str = "dev-123";

fn key() -> SigningKey {
    SigningKey::from_bytes(&[7u8; 32])
}

fn pub_b64() -> String {
    base64::engine::general_purpose::STANDARD.encode(key().verifying_key().to_bytes())
}

fn t(s: &str) -> DateTime<Utc> {
    s.parse().unwrap()
}

fn sign(json: &str) -> SignedLicense {
    SignedLicense { license: json.to_string(), signature: base64::engine::general_purpose::STANDARD.encode(key().sign(json.as_bytes()).to_bytes()) }
}

fn license(products: &str, expires: Option<&str>, validate_after: Option<&str>) -> SignedLicense {
    let q = |o: Option<&str>| o.map_or("null".to_string(), |s| format!("\"{s}\""));
    sign(&format!(
        r#"{{"app":"allinone","key":"ABAY-8F3K-Q9XZ-2M7P","plan":"1y","products":{products},"expires_at":{},"device_id":"{DEVICE}","issued_at":"2026-11-30T10:00:00Z","validate_after":{}}}"#,
        q(expires),
        q(validate_after)
    ))
}

const NOW: &str = "2026-12-02T12:00:00Z";

#[test]
fn valid_license_verifies() {
    let d = verify(&license(r#"["*"]"#, Some("2027-11-30T00:00:00Z"), Some("2026-12-07T10:00:00Z")), &pub_b64(), DEVICE, t(NOW)).unwrap();
    assert_eq!(d.plan, "1y");
    assert_eq!(d.expires_at, Some(t("2027-11-30T00:00:00Z")));
}

#[test]
fn tampering_wrong_device_and_expiry_are_rejected() {
    let mut s = license(r#"["pdf"]"#, None, None);
    s.license = s.license.replace(r#"["pdf"]"#, r#"["*"]"#);
    assert_eq!(verify(&s, &pub_b64(), DEVICE, t(NOW)), Err(LicenseError::BadSignature), "edited after signing");
    let other = SigningKey::from_bytes(&[9u8; 32]);
    let forged = SignedLicense { signature: base64::engine::general_purpose::STANDARD.encode(other.sign(s.license.as_bytes()).to_bytes()), ..s };
    assert_eq!(verify(&forged, &pub_b64(), DEVICE, t(NOW)), Err(LicenseError::BadSignature), "signed by someone else");
    assert_eq!(verify(&license(r#"["*"]"#, None, None), &pub_b64(), "other-pc", t(NOW)), Err(LicenseError::WrongDevice));
    assert_eq!(verify(&license(r#"["*"]"#, Some("2026-12-01T00:00:00Z"), None), &pub_b64(), DEVICE, t(NOW)), Err(LicenseError::Expired));
    let junk = SignedLicense { license: "x".into(), signature: "not base64!".into() };
    assert_eq!(verify(&junk, &pub_b64(), DEVICE, t(NOW)), Err(LicenseError::BadSignature));
}

#[test]
fn a_broken_built_in_key_is_not_blamed_on_the_license() {
    let ok = license(r#"["*"]"#, None, None);
    // A key pasted with a line break or spaces still works.
    assert!(verify(&ok, &format!(" {}\n", pub_b64()), DEVICE, t(NOW)).is_ok());
    assert_eq!(verify(&ok, "not-a-key", DEVICE, t(NOW)), Err(LicenseError::BadAppKey));
    assert_eq!(verify(&ok, "AAAA", DEVICE, t(NOW)), Err(LicenseError::BadAppKey), "too short");
}

#[test]
fn license_for_another_abay_product_is_rejected() {
    let other = sign(r#"{"app":"otherapp","key":"X","plan":"1y","products":["*"],"expires_at":null,"device_id":"dev-123","issued_at":"2026-11-30T10:00:00Z","validate_after":null}"#);
    assert_eq!(verify(&other, &pub_b64(), DEVICE, t(NOW)), Err(LicenseError::WrongApp));
}

#[test]
fn offline_grace_is_14_days_and_lifetime_never_validates() {
    let sub = verify(&license(r#"["*"]"#, Some("2027-11-30T00:00:00Z"), Some("2026-12-07T10:00:00Z")), &pub_b64(), DEVICE, t(NOW)).unwrap();
    assert_eq!(validation(&sub, t("2026-12-07T09:00:00Z")), Validation::NotNeeded);
    assert_eq!(validation(&sub, t("2026-12-08T00:00:00Z")), Validation::Due);
    assert_eq!(validation(&sub, t("2026-12-21T10:00:00Z")), Validation::Due, "day 14 still works");
    assert_eq!(validation(&sub, t("2026-12-21T10:00:01Z")), Validation::Overdue);
    let lifetime = verify(&license(r#"["*"]"#, None, Some("2026-12-07T10:00:00Z")), &pub_b64(), DEVICE, t(NOW)).unwrap();
    assert_eq!(validation(&lifetime, t("2030-01-01T00:00:00Z")), Validation::NotNeeded);
}

#[test]
fn products_unlock_only_their_tools() {
    let pdf = verify(&license(r#"["pdf"]"#, None, None), &pub_b64(), DEVICE, t(NOW)).unwrap();
    assert!(unlocks(&pdf, ToolId::Pdf));
    assert!(!unlocks(&pdf, ToolId::Video));
    let all = verify(&license(r#"["*"]"#, None, None), &pub_b64(), DEVICE, t(NOW)).unwrap();
    assert!(ToolId::ALL.iter().all(|tool| unlocks(&all, *tool)));
}

#[test]
fn free_limits_are_enforced() {
    let free = Limits::free();
    assert!(free.check_batch(&[1; 10]).is_ok());
    let e = free.check_batch(&[1; 11]).unwrap_err();
    assert!(matches!(e, AppError::Limit(_)) && e.to_string().contains("up to 10 files"), "{e}");
    let e = free.check_batch(&[501 * 1024 * 1024]).unwrap_err();
    assert!(e.to_string().contains("500 MB"), "{e}");
    assert_eq!((free.max_parallel, free.ocr_pages, free.recorder_secs, free.watermark, free.hardware_encoding), (1, Some(10), Some(900), true, false));
    assert!(!free.capture_ocr && !free.annotate_full && !free.ai && Limits::paid().capture_ocr && Limits::paid().annotate_full);
    let basic = Limits::basic();
    assert_eq!((basic.max_files, basic.recorder_secs, basic.ocr_pages, basic.watermark, basic.ai), (Some(50), Some(3600), Some(100), false, false));
    assert!(basic.hardware_encoding && (1..=2).contains(&basic.max_parallel));
    assert!(basic.check_batch(&[3 * 1024 * 1024 * 1024]).is_err(), "Basic stops at 2 GB");
    assert!(Limits::paid().ai && Limits::for_tier(Tier::Basic) == basic);
    let paid = Limits::paid();
    assert!(paid.check_batch(&vec![u64::MAX; 500]).is_ok());
    assert!((1..=4).contains(&paid.max_parallel));
}

/// Free limits for one app: the shared free limits plus that app's daily number.
fn free_for(tool: ToolId) -> Limits {
    Limits { daily: Some(daily::free_daily(tool)), ..Limits::free() }
}

#[test]
fn manager_state_and_overdue_pause() {
    // The manager verifies against the built-in key, so here we test the pieces it combines.
    let m = LicenseManager::new(DEVICE.into());
    assert!(!m.is_unlocked(ToolId::Pdf, t(NOW)));
    assert_eq!(m.limits_for(ToolId::Pdf, t(NOW)), free_for(ToolId::Pdf));
    assert_eq!(m.max_parallel(t(NOW)), 1);
    let info = m.info(t(NOW));
    assert!(!info.active && info.key_hint.is_none() && info.limits["pdf"] == free_for(ToolId::Pdf));
    // A license signed by an unknown key is refused and explained.
    assert!(m.apply(&license(r#"["*"]"#, None, None), t(NOW)).is_err());
    assert!(m.info(t(NOW)).problem.unwrap().contains("signature"));
}

#[test]
fn expired_mock_license_is_remembered_as_ended() {
    // The mock fixture runs 3 months from 2026-12-02; long after that it has ended.
    let s: SignedLicense = serde_json::from_str(include_str!("mock_signed_fixture.json")).unwrap();
    let m = LicenseManager::new("fixture-device".into());
    let later = t("2028-01-01T00:00:00Z");
    assert_eq!(m.apply(&s, later), Err(LicenseError::Expired));
    let info = m.info(later);
    assert!(!info.active && info.problem.is_none());
    let ended = info.ended.expect("ended subscription shown");
    assert_eq!((ended.plan.as_str(), ended.key_hint.as_str()), ("3m", "TEST-3M"));
    assert_eq!(m.limits_for(ToolId::Video, later), free_for(ToolId::Video));
    // Turning the clock back afterwards does not bring it back.
    assert_eq!(m.apply(&s, t(NOW)), Err(LicenseError::Expired));
    // Renewed (a fresh run in its valid time): a valid license replaces the ended state.
    let m = LicenseManager::new("fixture-device".into());
    assert!(m.apply(&s, t(NOW)).is_ok());
    assert!(m.info(t(NOW)).ended.is_none());
}

#[test]
fn license_time_never_runs_backwards() {
    let (a, b) = (t("2026-12-01T00:00:00Z"), t("2027-06-01T00:00:00Z"));
    assert_eq!(trusted_now(a, b, None), b, "the clock was turned back: keep the later time");
    assert_eq!(trusted_now(b, a, None), b);
    assert_eq!(trusted_now(a, a, Some(b)), b, "never before the license was signed");
    // Remembered from an earlier run.
    let m = LicenseManager::with_seen(DEVICE.into(), b);
    assert!(m.clock(a) >= b);
}

#[test]
fn key_masking() {
    assert_eq!(mask_key("ABAY-8F3K-Q9XZ-2M7P"), "ABAY-****-****-2M7P");
    assert_eq!(mask_key("TEST-ALL"), "TEST-ALL");
    assert_eq!(mask_key("x"), "****");
}

/// A license signed by the real mock server (Node crypto) verifies in Rust with the committed
/// dev public key: proves both sides agree on bytes, encoding and key.
#[test]
fn mock_server_signature_verifies_with_dev_key() {
    let s: SignedLicense = serde_json::from_str(include_str!("mock_signed_fixture.json")).unwrap();
    let d = verify(&s, public_key::DEV_PUBLIC_KEY, "fixture-device", t(NOW)).unwrap();
    assert_eq!((d.app.as_str(), d.plan.as_str(), d.products.as_slice()), ("allinone", "3m", ["*".to_string()].as_slice()));
    assert!(ToolId::ALL.iter().all(|tool| unlocks(&d, *tool)), "one subscription unlocks every tool");
    assert_eq!(verify(&s, public_key::DEV_PUBLIC_KEY, "someone-else", t(NOW)), Err(LicenseError::WrongDevice));
}

#[test]
fn tier_from_license() {
    let mut d = verify(&license(r#"["*"]"#, Some("2027-11-30T00:00:00Z"), None), &pub_b64(), DEVICE, t(NOW)).unwrap();
    assert_eq!(d.tier(), Tier::Pro, "older keys without a tier are Pro");
    d.tier = Some("basic".into());
    assert_eq!(d.tier(), Tier::Basic);
    d.tier = Some("pro".into());
    assert_eq!(d.tier(), Tier::Pro);
}
