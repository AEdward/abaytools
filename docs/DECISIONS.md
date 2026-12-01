# Decisions

Decisions not covered by DEVELOPER_SPEC.md.

- **2026-11-30: React 19 instead of 18.** `create-tauri-app` ships React 19. Nothing we need works differently.
- **2026-11-30: Tailwind v4.** Design tokens are CSS variables in `src/index.css` (`@theme`), not `tailwind.config`. `--primary` mirrors `brand.ts`.
- **2026-11-30: HashRouter** for tool routes. It works with Tauri's custom protocol without server rewrites.
- **2026-11-30: Small in-house `t()`** in `src/i18n/index.ts` instead of an i18n library for now. Swap later if plurals or number formatting are needed.
- **2026-11-30: Flavor chosen at build time** through the `ABAY_FLAVOR` env var, injected by Vite `define`.
- **2026-11-30: shadcn/ui** is configured (`components.json`, `cn()`), but components are added with `npx shadcn add <name>` only when a phase needs them.
- **2026-11-30: Tests import `vitest` explicitly** (no globals). On Windows, run npm scripts from `E:\...` (uppercase drive). A lowercase `e:\` cwd makes Vitest load two module copies, which breaks jest-dom matchers and suite lookup.
- **2026-12-01: One job per input file.** `enqueue_jobs` creates one job per input, so each file gets its own progress, cancel button and error. Multi-input tools (PDF merge, images→PDF) will pass a single job with several inputs when they arrive.
- **2026-12-01: Job event payloads.** `job://progress` = `{id, progress}`; `job://status` = `{id, status}`, where `status` is tagged by `state` (`queued|running|done|failed|cancelled`) and carries `outputs` or `error` inside.
- **2026-12-01: Cancellation = drop the runner future.** Engines must spawn child processes with `kill_on_drop(true)` and write to a temp path that is removed on drop, so cancelling kills the process and leaves no partial file.
- **2026-12-01: Parallel jobs fixed at 1 (free) until phase 7** wires `LicenseState`. Never hard-coded as paid.
- **2026-12-01: UI settings persist in localStorage** (zustand `persist`): output folder, recursive folders. The backend default output folder is used when none is chosen.
- **2026-12-01: Until each tool's engine lands, every tool runs the demo runner** (`jobs/runner.rs::runner_for`). The screen shows a "Preview" note so this isn't mistaken for real conversion.
