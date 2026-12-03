use serde_json::{json, Value};
use std::io::{self, Write};
use std::path::Path;
use std::{env, fs, process::ExitCode};

fn item(entry: fs::DirEntry, extension: &str) -> io::Result<Option<Value>> {
    let name = entry.file_name();
    let Some(name) = name.to_str() else {
        return Ok(None);
    };
    let (clean, enabled) = match name.strip_suffix(".disabled") {
        Some(clean) => (clean, false),
        None => (name, true),
    };
    let matches = Path::new(clean)
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case(extension));
    if !matches || !entry.file_type()?.is_file() {
        return Ok(None);
    }
    let metadata = entry.metadata()?;
    Ok(Some(json!({
        "fileName": name,
        "cleanFileName": clean,
        "enabled": enabled,
        "sizeBytes": metadata.len(),
    })))
}

fn scan(dir: &Path, extension: &str, mut output: impl Write) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        if let Some(record) = item(entry?, extension)? {
            serde_json::to_writer(&mut output, &record)?;
            output.write_all(b"\n")?;
        }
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
