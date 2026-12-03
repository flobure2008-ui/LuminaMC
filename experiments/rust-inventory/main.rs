use serde::Serialize;
use std::io::{self, Write};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use std::{env, fs, process::ExitCode};

fn modified_ms(time: SystemTime) -> io::Result<i64> {
    // Match the Node Stats floating-point conversion and Math.round semantics.
    let ns = match time.duration_since(UNIX_EPOCH) {
        Ok(duration) => duration.as_nanos() as i128,
        Err(error) => -(error.duration().as_nanos() as i128),
    };
    let ms = ns.div_euclid(1_000_000_000) as f64 * 1_000.0
        + ns.rem_euclid(1_000_000_000) as f64 / 1_000_000.0;
    let floor = ms.floor();
    let rounded = floor + if ms - floor >= 0.5 { 1.0 } else { 0.0 };
    if rounded.abs() > 8_640_000_000_000_000.0 {
        return Err(io::Error::other("Modification time out of range"));
    }
    Ok(rounded as i64)
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InventoryRecord<'a> {
    file_name: &'a str,
    clean_file_name: &'a str,
    enabled: bool,
    size_bytes: u64,
    modified_ms: i64,
}

fn scan(dir: &Path, extension: &str, mut output: impl Write) -> io::Result<()> {
    let suffix = format!(".{extension}");
    let disabled_suffix = format!("{suffix}.disabled");
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name();
        let name = name
            .to_str()
            .ok_or_else(|| io::Error::other("File name requires Node compatibility"))?;
        let lower_name = name.to_ascii_lowercase();
        if !lower_name.ends_with(&suffix) && !lower_name.ends_with(&disabled_suffix) {
            continue;
        }
        let metadata = entry.metadata()?;
        // Keep the legacy Node behavior for links and any other non-regular entries.
        if !metadata.is_file() || entry.file_type()?.is_symlink() {
            return Err(io::Error::other("Entry requires Node compatibility"));
        }
        let clean_name = name.strip_suffix(".disabled");
        serde_json::to_writer(
            &mut output,
            &InventoryRecord {
                file_name: name,
                clean_file_name: clean_name.unwrap_or(name),
                enabled: clean_name.is_none(),
                size_bytes: metadata.len(),
                modified_ms: modified_ms(metadata.modified()?)?,
            },
        )?;
        output.write_all(b"\n")?;
    }
    output.flush()
}

fn run() -> io::Result<()> {
    let mut args = env::args_os().skip(1);
    let usage = || io::Error::other("usage: luminamc-inventory <directory> <jar|zip>");
    let dir = args.next().ok_or_else(usage)?;
    let ext = args.next().ok_or_else(usage)?;
    let ext = match ext.to_str() {
        Some(value @ ("jar" | "zip")) if args.next().is_none() => value,
        _ => return Err(usage()),
    };
    scan(
        Path::new(&dir),
        ext,
        io::BufWriter::new(io::stdout().lock()),
    )
}

fn main() -> ExitCode {
    if let Err(error) = run() {
        eprintln!("Inventory failed: {error}");
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}
