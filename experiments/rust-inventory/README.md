# Opt-in Rust mod inventory
This experiment only swaps the mod-folder inventory in an unpackaged development run.
Electron still owns the UI, IPC, configuration, downloads, game launch, and the fallback.
The package and updater do not ship or use the experimental executable.

1. From the repository root, run `cargo build --locked --release --manifest-path experiments/rust-inventory/Cargo.toml`.
2. Run `LUMINAMC_TEST_RUST_INVENTORY=1 node --test tests/*.test.cjs` (PowerShell: set
   `$env:LUMINAMC_TEST_RUST_INVENTORY='1'`, then run the test command).
3. Set `LUMINAMC_RUST_INVENTORY=1` in the environment and start the launcher using
   `npm run dev:electron` with its dev server running.
4. Remove the environment flag to go back to Node.

The helper reads names, sizes and timestamps, not mod contents. Node adds the
existing display metadata. The launcher falls back on missing binaries, errors,
timeouts, malformed output, or inventory sizes beyond the output limit; it does not
use partial Rust results. Non-regular entries also use the existing Node behavior.

## Cloud Linux baseline

Synthetic ordinary mod files, 21 warm runs per implementation, with matching
records checked on every run. End-to-end Rust measurement includes process
startup and JSON parsing. Median inventory time:

| Files | Node | Rust helper |
| ---: | ---: | ---: |
| 100 | 0.40 ms | 3.23 ms |
| 10,000 | 44.97 ms | 48.45 ms |

This is a compatibility pilot, not a Linux speedup. Whole-launcher startup, RAM,
and the Windows benchmark for this integration have not been measured.

## Private Windows 11 / Linux preview

The packaging command is separate from the stable release workflow. It produces
an unpacked x64 preview by default, names it separately, uses its own app-data folder,
and never publishes or creates a tag. Do not copy stable worlds into the preview
until you have a backup.

```text
cargo build --locked --release --manifest-path experiments/rust-inventory/Cargo.toml
npm ci
npm run build
node scripts/pack-rust-preview.cjs 1.1.0-alpha.1
```

Set `LUMINAMC_TEST_RUST_INVENTORY=1` before running `node --test tests` for native
parity tests. The packaged preview uses the Rust helper only when opening the
mod inventory with at least 4,096 matching files, not during startup or at idle.
For smaller folders it uses Node to avoid the cost of spawning a child process.
Set `LUMINAMC_RUST_INVENTORY=1` to force the helper for testing. Concurrent requests for the same
folder share one scan. If the helper fails, Node reads the inventory instead;
set `LUMINAMC_RUST_INVENTORY=0` to skip Rust entirely. The preview keeps GPU
acceleration on, but turns off live blur, uses a 1x 3D canvas, and pauses 3D
rendering while hidden. For a development test, set `LUMINAMC_LOW_POWER=1`.

Before a public alpha, compare cold start, time to usable UI, first and repeated
mod opens, idle CPU/GPU, process-tree RSS, and unplugged energy use against stable.
Use the same laptop, game data, display settings, OS power profile, and test
sequence for each comparison. Test Windows 11 and Linux independently. Include
a launch from a fresh preview profile, missing-helper fallback, and a check that
stable data stays untouched. Lower launcher workload is not a measurement of
battery life, and this work does not tune Minecraft's own power use.

Run `node scripts/benchmark-rust-inventory.cjs` on either host after building
the helper. It checks matching output and reports end-to-end median and p95
latency, including spawn and parsing. This measures inventory, not startup,
RAM, or unplugged power consumption.

## Linux portable packages

On Linux x64, with the Rust toolchain installed:

```sh
rustup target add x86_64-unknown-linux-musl
cargo build --locked --release --target x86_64-unknown-linux-musl --manifest-path experiments/rust-inventory/Cargo.toml
npm ci
npm run build
node scripts/pack-rust-preview.cjs 1.1.0-alpha.1 --linux-portable
```

This creates an AppImage and a gzip-compressed tar archive without publishing
either. The archive is the no-FUSE alternative: extract it and start
`luminamc-rust-preview` from the extracted directory. The Rust helper is linked
statically in these packages, but Electron still needs a compatible glibc-based
Linux desktop and its system libraries. ARM64 and musl-only distributions
such as Alpine are not supported by this x64 Electron build. Test actual target
distros before labeling them supported.

The startup view now loads basic instance information before folder counts.
Counts are filled in afterward; an ellipsis is not zero. Neither profile
migration nor a Minecraft game download happens as part of this change.
