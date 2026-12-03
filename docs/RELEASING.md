# Releasing Abay All-in-One Tools

## One-time setup (GitHub → Settings → Secrets and variables → Actions)

| Secret | What it is |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | Contents of the updater private key (`C:\Users\pc\.tauri\abaytools-updater.key`, created 2026-12-03, no password). |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Leave empty (the key has no password). |
| `ABAY_LICENSE_PUBLIC_KEY` | The **production** Ed25519 public key of the real license server (base64). The release workflow refuses to build without it, because the dev key's private half is in this repo. |

**Back up the updater private key** (password manager or an offline USB drive). If it is lost,
installed apps can never auto-update again: users would have to download a new installer by hand.
The matching public key is in `src-tauri/tauri.conf.json` → `plugins.updater.pubkey`.

## Making a release

1. Bump `version` in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json`.
2. Commit, then tag and push: `git tag v0.2.0 && git push origin v0.2.0`.
3. The `release` workflow runs the checks, builds the Windows installer, signs the update files,
   and creates a **draft** GitHub release with the installer, `.sig` files and `latest.json`.
4. Test the installer, then publish the release.
5. Upload `latest.json` and the installer to `https://abaytools.com/downloads/all-in-one/`
   (the URL in `plugins.updater.endpoints`). Installed apps check it on start, once a day.

Local builds (`npm run tauri build`) don't make updater files and need no secrets. They use the
dev license key, so **never give a locally built installer to customers.**

## Windows signing (Authenticode): not set up yet

Without it, Windows SmartScreen shows "Windows protected your PC / unknown publisher".
Choose one, then add its secrets and a sign step (Tauri: `bundle.windows.signCommand`):
- **Azure Trusted Signing** (about $10/month; needs a company with 3+ years of history, or an individual in the US/Canada).
- **OV/EV certificate** from a CA (Sectigo, SSL.com, DigiCert; about $200–600/year; EV now also needs a hardware token or cloud HSM).

## macOS (later)

Apple Developer ID ($99/year) + notarisation: secrets `APPLE_CERTIFICATE`,
`APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`. Add `macos-latest`
to the workflow matrix after the macOS phase.
