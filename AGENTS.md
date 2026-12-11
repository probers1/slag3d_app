# SLAG3D — OpenCode notes

Tauri v2 desktop app: React 19 + Vite (`src/`) and Rust (`src-tauri/`), single local user, no auth. No other instruction files; `.opencode/opencode.json` only loads a plugin.

## Read the right sources

- `README.md`, `MIGRATION_GUIDE.md` and `SECURITY_GUIDE.md` describe the **current Tauri app**. `AUDIT_REPORT.md` and `docs/superpowers/*` are explicitly marked historical (old conversion audit/plan/spec) — don't follow their checklists or schema notes. As always, `package.json`, `src-tauri/tauri.conf.json` and the code win if docs and code disagree.
- Current DB schema is **v8**. Migrations run on every startup in `src-tauri/src/db/schema.rs`: v5 seeds the default user, v6 drops the legacy `is_deleted`/`deleted_at` columns (hard deletes), v7 rebuilds tables to add `ON DELETE CASCADE` foreign keys, v8 adds a `blob` column to `files`. `schema_versions` is upserted to 8.

## Commands

- `npm run build:client` → `dist/` (`npm run build` is an alias). `npm run typecheck` runs `tsc --noEmit`. `npm run test` runs vitest (`vitest run`, node environment, `src/**/*.test.{ts,tsx}`). There is no lint script.
- `cd src-tauri && cargo check` and `cargo test` (24 unit tests across 6 suites: `db/tests.rs`, `errors.rs`, `services/tests.rs`, `services/path_util.rs`, `services/archive.rs`, `services/backup.rs` — migrations, extension allowlist, path traversal, archive/backup round-trips, rollback). Run both after Rust changes.
- `npm run tauri dev` starts Vite automatically: `beforeDevCommand` runs `npm run dev:client` (`vite --port 3000`) from the repo root, matching `devUrl`. `DISABLE_HMR=true` still disables HMR and watching.
- `npm run build:desktop` = `sync-version && tauri build`. `scripts/sync-version.js` rewrites committed `package.json`, `tauri.conf.json` and `src-tauri/Cargo.toml` versions from the latest `v*` git tag (semver-sorted; defaults to `0.0.0` with no tags), so expect dirty files afterward (Cargo refreshes `Cargo.lock` on the next build). CI runs `npm run tauri build` directly, using committed versions.
- `.github/workflows/ci.yml` runs typecheck, frontend build, `cargo check` and `cargo test` on pushes to `main` and on pull requests. It does **not** run `npm run test` (vitest) — frontend tests are not exercised in CI.
- Bundle targets in `tauri.conf.json` are `appimage`, `nsis`, `dmg` (each used only on its own platform); `.deb`/`.msi` are not built. CI builds a universal macOS DMG (`npm run tauri build -- --target universal-apple-darwin`). Output: `src-tauri/target/<target>/release/bundle/`.
- `src-tauri/icons/` currently contains only `icon.ico` and `icon.png`; `bundle.icon` lists only `icons/icon.png`. There is no `icon.icns`, so the macOS bundle is incomplete — regenerate the full iconset with `npm run tauri icon` and list all icons in `bundle.icon` before relying on the macOS/Windows builds.

## Architecture that affects edits

- Components call `apiFetch('/api/...')` from `src/utils/api.ts`: a shim mapping legacy Express REST paths to Tauri `invoke()` commands. Add routes there and register commands in `src-tauri/src/lib.rs`; there is no HTTP server. Unhandled routes deliberately warn and return 404.
- Thumbnails are client-side: `ModelCard` → `src/utils/renderQueue.ts` (serial, deduped, capped) → `clientThumbnailRenderer.ts` (Three.js/WebGL) → `invoke('save_thumbnail')`. `/api/models/{id}/regenerate-thumbnail` is an intentional no-op that flips status to pending.
- `read_file` returns raw IPC bytes; `fetchFileAsBlobUrl` handles ArrayBuffer, JSON byte array, and base64 because all three occur across Tauri transports. Keep all branches.
- Downloads use a native save dialog plus `invoke('save_downloaded_file', { sourcePath, destPath })` — anchor-click downloads silently fail on Linux AppImage. PDF attachments render in `PdfViewerModal` via a blob with `application/pdf` MIME.
- All asset path resolution (custom protocol, `read_file`, `save_downloaded_file`) goes through `services/path_util.rs::resolve_upload_relative_path` — scheme variants, URL decoding, canonical containment. Put path/security fixes there; archive extraction has its own `is_safe_path` in `services/archive.rs`.
- Backup/restore: Navbar → `BackupModal` → `invoke('create_backup' | 'import_backup')` (`commands/backup.rs`, `services/backup.rs`). The ZIP holds `manifest.json`, a `vault.db` snapshot made with `VACUUM INTO`, and `uploads/` (no `tmp/`). Restore validates the archive, copies the DB into the existing live connection via SQLite's online backup API, migrates, and swaps `uploads/`; scratch space is `<app_data>/.backup-work`.
- `slag3d-asset://` serves files under `<app_data>/uploads`; Windows/WebView2 uses `http://slag3d-asset.localhost/...`. `toAssetUrl` in `api.ts` rewrites only thumbnail paths; model files go through `read_file` → blob URL.
- DB: one shared `Mutex<Connection>` with WAL + 5s busy_timeout; migrations run on every startup in `db/schema.rs`; `DEFAULT_USER_ID` stands in for the single user. Get paths from `services/storage.rs` helpers (`get_app_data_dir`, `get_uploads_dir`, `get_models_dir`, `get_thumbnails_dir`, `get_tmp_dir`, `get_model_dir`, `ensure_model_dir`, `get_unique_filename`) and `SLAG3D_APP_DATA_DIR` — never hardcode them.
- `src-tauri/src/db/mod.rs` contains dead placeholder helpers (`list_models`, `insert_model`, etc.) that return empty results — the real query logic lives in `commands/*.rs`. Don't mistake them for the live code path.

## Gotchas

- `vite.config.ts`: `DISABLE_HMR=true` disables both HMR and file watching (AI Studio workaround) — leave that logic intact.
- `main.rs` sets `GTK_THEME=Adwaita:dark` unless already set, for native GTK select popups.
- The release workflow builds on `v*` tags across Linux/Windows/macOS; the Windows cross-build needs `RUSTFLAGS=-C link-arg=-fuse-ld=lld`.
- `Cargo.toml` declares `tokio` (features `["full"]`) and `image = "0.24"` but neither is referenced anywhere in `src/` — they are unused deps. `zip` (0.6) and `base64` (0.21) are also outdated.

## Context Management
- Call the `compact_context` tool at natural task boundaries (after finishing a multi-file search, resolving a bug, or completing a milestone) or whenever the conversation has accumulated extensive tool output.
- Before calling `compact_context`, ensure all pending file edits are saved and summarize the active task state so work can resume cleanly.
