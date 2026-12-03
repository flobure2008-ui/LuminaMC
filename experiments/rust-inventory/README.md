# LuminaMC Rust inventory experiment

A standalone, read-only prototype of the local mods and packs inventory step. It lists regular `.jar` or `.zip` files, including `.disabled` variants, as newline-delimited JSON. It does not open archives, visit subdirectories, read account data, or launch Minecraft. Electron does not call this tool, and it is not included in releases. Discard any output if the process exits nonzero.

## Build and test

From this directory, with Rust/Cargo and Node installed:

```sh
cargo build --release --locked
node --test inventory.test.cjs
```

Run `target/release/luminamc-inventory <directory> jar` (use the `.exe` in `target/release` on Windows). Use `zip` for packs. `node benchmark-node.cjs <directory> jar` provides a standalone Node baseline. Compare the output independently of file order. A standalone benchmark does not establish lower memory use or faster startup in the full launcher. Test on a real Windows install before considering integration.
