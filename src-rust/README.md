# LuminaMC Experimental Native Rust Launcher

This workspace contains the experimental Rust-native migration of LuminaMC. It lives alongside the existing Electron + React launcher without modifying or replacing it.

## Workspace Crates

- **`core` (`luminamc-core`)**: Pure-Rust domain logic shared across targets:
  - `paths`: Safe path containment (`resolve_contained_path`), instance key and version validation, symlink/junction guards, and isolated platform path resolution.
  - `instances`: Strictly read-only `instance.json` parsing and content folder counting (never creates folders, never reads `config.json` or account tokens).
  - `settings`: Rust-owned settings schema (`Classic` / `Refined` / `Modrinth` appearance, accent palette, surface intensity, memory & path preferences) with validation and an explicit guard refusing to overwrite legacy `LuminaData`.
- **`desktop` (`luminamc-desktop`)**: Standalone native Windows desktop GUI built with `eframe` / `egui` (`glow` backend, embedded PNG icon via `image`, zero WebView, zero Node.js runtime).
- **`napi` (`luminamc-napi`)**: Existing N-API bridge used by the legacy Electron launcher.

## Why These Dependencies

- `serde` + `serde_json` (`luminamc-core`): Typed, schema-bounded JSON parsing/serialization for `instance.json` (presentation fields only) and `LuminaRust/settings.json`.
- `eframe` (`luminamc-desktop`, `glow` + `default_fonts` + `system_fonts` + `accesskit` + `clipboard`, without `wgpu` or WebView): Lightweight pure-Rust immediate-mode native GUI with OpenGL rendering, accessibility support, and standalone single-binary compilation.
- `image` (`luminamc-desktop`, `png` feature only): Decodes the embedded `assets/icon.png` at startup without external asset files.

## Storage Isolation

- **Legacy Electron launcher data**: `%APPDATA%\LuminaMC\LuminaData\` (`config.json`, `instances\`, `minecraft_shared\`, `runtimes\`, `skins\`).
  - The experimental Rust launcher reads `%APPDATA%\LuminaMC\LuminaData\instances\*\instance.json` **strictly read-only** and **never** reads `config.json` or account tokens.
- **Rust-owned settings**: `%APPDATA%\LuminaMC\LuminaRust\settings.json`.
  - Completely separate from `LuminaData\config.json` so both launchers can coexist safely.

## Standalone Cargo Workflow (No Node.js Required)

Run from the repository root (or inside `src-rust/` without `--manifest-path`):

```powershell
# Format check
cargo fmt --manifest-path src-rust/Cargo.toml --all -- --check

# Unit tests (core, napi, desktop UI state)
cargo test --manifest-path src-rust/Cargo.toml --workspace

# Lint with warnings denied
cargo clippy --manifest-path src-rust/Cargo.toml --workspace --all-targets -- -D warnings

# Build standalone release executable
cargo build --manifest-path src-rust/Cargo.toml -p luminamc-desktop --release

# Run the standalone executable directly (no Node/Electron required)
.\src-rust\target\release\luminamc-desktop.exe
```
