# Decisions

Decisions not covered by DEVELOPER_SPEC.md.

- **2026-11-30: React 19 instead of 18.** `create-tauri-app` ships React 19. Nothing we need works differently.
- **2026-11-30: Tailwind v4.** Design tokens are CSS variables in `src/index.css` (`@theme`), not `tailwind.config`. `--primary` mirrors `brand.ts`.
- **2026-11-30: HashRouter** for tool routes. It works with Tauri's custom protocol without server rewrites.
- **2026-11-30: Small in-house `t()`** in `src/i18n/index.ts` instead of an i18n library for now. Swap later if plurals or number formatting are needed.
- **2026-11-30: Flavor chosen at build time** through the `ABAY_FLAVOR` env var, injected by Vite `define`.
- **2026-11-30: shadcn/ui** is configured (`components.json`, `cn()`), but components are added with `npx shadcn add <name>` only when a phase needs them.
- **2026-11-30: Tests import `vitest` explicitly** (no globals). On Windows, run npm scripts from `E:\...` (uppercase drive). A lowercase `e:\` cwd makes Vitest load two module copies, which breaks jest-dom matchers and suite lookup.
