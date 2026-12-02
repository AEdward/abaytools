# CLAUDE.md — Abay Tools Desktop App

This repo is a cross-platform (Windows + macOS) desktop app: a suite of 6 media/document tools sold by subscription with license keys.

**Read `docs/DEVELOPER_SPEC.md` before doing any work.** It is the source of truth for architecture, features, licensing and build phases.

## Quick facts
- Stack: **Tauri 2** (Rust backend) + **React 18 + TypeScript + Vite** frontend + **Tailwind CSS** + **shadcn/ui**.
- Heavy work is done by bundled CLI engines run as **Tauri sidecars**: `ffmpeg`, `ffprobe`, `pandoc`, `qpdf`, `tesseract`. Images use the Rust `image` crate (+ `libvips` later if needed).
- Product name: **"Abay All-in-One Tools"** (website abaytools.com hosts several products) (standalone apps: "Abay Video Converter", "Abay PDF Toolkit", etc.). Keep it in ONE place (`src/config/brand.ts` and `tauri.conf.json`) so it can be renamed.
- One codebase builds the full Abay Tools or a single standalone tool (see "Build flavors" in the spec).

## Commands
- `npm install` — install frontend deps
- `npm run tauri dev` — run the app in dev mode
- `npm run tauri build` — build installers
- `npm run build:flavor -- <flavor>` — build a standalone tool (e.g. `compressor`, `pdf`)
- `npm run lint` / `npm run typecheck` / `npm test`
- `cd src-tauri && cargo test && cargo clippy -- -D warnings`

## Rules
1. Work **phase by phase** as listed in the spec. Finish, test and commit a phase before starting the next.
2. Never block the UI thread. All conversions run in the Rust job queue and report progress via events.
3. Never build shell strings. Pass engine arguments as arrays. Validate every input path.
4. Every tool must respect `LicenseState` (free-mode limits vs paid). Never hard-code "paid".
5. Never overwrite the user's source files. Output goes to the chosen output folder with a non-clashing name.
6. Keep all user-facing text in `src/i18n/en.json`. The app is English-only (international audience).
7. Write tests for Rust engine argument builders and license verification.
8. If a decision isn't covered by the spec, choose the simplest option and add a note to `docs/DECISIONS.md`.
