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
3. The `release` workflow checks the tag matches the version, runs the checks, then builds **8 apps
   in parallel** for Windows and Linux (the All-in-One + 7 standalone apps). They all go into one
   **draft** GitHub release (customers cannot see drafts). File names carry no version, so the
   website's download links never change:
   - `abay-<slug>_x64-setup.exe` (Windows), `abay-<slug>_amd64.AppImage`, `abay-<slug>_amd64.deb`,
     `abay-<slug>.x86_64.rpm` (Linux), each with a `.sig` where the updater needs one.
   - `<slug>-latest.json`: that app's update feed (Windows + Linux).

   Slugs: `all-in-one`, `video-converter`, `image-converter`, `document-converter`, `pdf-toolkit`,
   `video-compressor`, `screen-recorder`, `screenshot`.
4. Test the installers, then click **Publish release**.
5. Publishing starts the `publish-r2` workflow: it copies the packages and the feeds (as
   `<slug>/latest.json`) to Cloudflare R2, deletes the previous version, and refuses to upload if
   the bucket would pass 9 GB. Installed apps see the update on their next start.

## Abay Trading Journal: its own releases
The journal is not part of the `v*` releases. Its version is `FLAVORS.journal.version` in
`scripts/flavors.mjs`. To release it:
1. Bump that version (and add the "what's new" lines to `changelog` in `src/i18n/en.json`).
2. Commit, then tag and push: `git tag journal-v1.0.5 && git push origin journal-v1.0.5`.
3. The release workflow builds only the journal into a draft release "Abay Trading Journal v1.0.5".
4. Test, then **Publish release**: publish-r2 replaces only the `trading-journal/` files on R2;
   the other apps' downloads are left alone.

## Abay Trading Journal (MT5 link)
The `journal` build packs `helpers/mt5/abay_mt5.py` into `abay-mt5.exe` with PyInstaller on the
runner (versions in `helpers/mt5/requirements.txt`) and ships it next to the app's exe. A local
`npm run build:flavor -- journal` needs `src-tauri/binaries/mt5/abay-mt5.exe` built first.
Unsigned PyInstaller exes are sometimes flagged by antivirus; Windows signing (below) helps.

## Cloud backup (Google Drive)
Google Cloud project `abay-trading-journal` (kept apart from `abay-tools`, which runs the
website's Google sign-in): Drive API on, consent screen External, scope `drive.file`
(non-sensitive), OAuth client of type "Desktop app". Its id and secret are the repository
secrets `ABAY_GDRIVE_CLIENT_ID` / `ABAY_GDRIVE_CLIENT_SECRET`, compiled in by the release build.
Local test: load them from the downloaded JSON into the same PowerShell before `tauri dev`.
While the consent screen is in Testing, only listed test users can connect; publish it (branding,
privacy policy, abaytools.com domain) before customers use it.

Dropbox: app "Abay Trading Journal" in the Dropbox App Console (Scoped access, App folder,
permission `files.content.write`, public clients / PKCE allowed). Dropbox wants exact redirect
URIs, so the app listens on one of three fixed ports: `http://127.0.0.1:53682/`, `:53683/`,
`:53684/` (all three registered). Its App key (shown as "API key") is the secret
`ABAY_DROPBOX_APP_KEY`; the App secret is not used.

## Cloudflare R2 (downloads.abaytools.com), one-time setup
1. Cloudflare dashboard -> R2 -> create bucket **`abay-downloads`** (R2 asks for a card even on the
   free plan; the size guard keeps us under the free 10 GB).
2. Bucket -> Settings -> Custom domains -> connect **`downloads.abaytools.com`** (abaytools.com's DNS
   must be on Cloudflare). Leave the r2.dev address off.
3. R2 -> Manage API tokens -> create a token with **Object Read & Write** on `abay-downloads` only.
4. Add GitHub secrets (desktop repo): `R2_ACCOUNT_ID` (shown on the R2 page), `R2_ACCESS_KEY_ID`,
   `R2_SECRET_ACCESS_KEY` (from step 3). Optional variable `R2_BUCKET` if the bucket has another name.
5. Re-publish an existing release by hand: Actions -> publish-r2 -> Run workflow -> tag.

Addresses: `https://downloads.abaytools.com/<slug>/abay-<slug>_x64-setup.exe` (website buttons) and
`https://downloads.abaytools.com/<slug>/latest.json` (built into each app as its update address).
Feeds are served with `no-cache`, packages with a 5-minute cache, and packages are uploaded before
feeds, so an app never sees an update before its file is there.

Local builds (`npm run tauri build`) don't make updater files and need no secrets. They use the
dev license key, so **never give a locally built installer to customers.**

## winget and Chocolatey (after each published release)
The `publish-r2` run attaches **store-manifests-<tag>** (Actions -> the run -> Artifacts):
- `winget/`: the 3 manifests for `AbayTools.AllInOne`. First time: fork `microsoft/winget-pkgs`, copy
  them to `manifests/a/AbayTools/AllInOne/<version>/`, open a pull request. Later versions: the same
  with the new folder (or `wingetcreate update AbayTools.AllInOne -v <version> -u <url> --submit`).
- `chocolatey/`: `choco pack` in that folder, then `choco push abay-all-in-one.<version>.nupkg
  --source https://push.chocolatey.org/` with your Chocolatey API key (first versions are reviewed
  by people, which takes a few days).
Both point at the stable R2 link and pin the installer's SHA-256, so publish to R2 first.

## Windows signing (Authenticode): not set up yet

Without it, Windows SmartScreen shows "Windows protected your PC / unknown publisher".
Choose one, then add its secrets and a sign step (Tauri: `bundle.windows.signCommand`):
- **Azure Trusted Signing** (about $10/month; needs a company with 3+ years of history, or an individual in the US/Canada).
- **OV/EV certificate** from a CA (Sectigo, SSL.com, DigiCert; about $200–600/year; EV now also needs a hardware token or cloud HSM).

## macOS (later)

Apple Developer ID ($99/year) + notarisation: secrets `APPLE_CERTIFICATE`,
`APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`. Add `macos-latest`
to the workflow matrix after the macOS phase.
