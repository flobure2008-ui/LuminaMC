use std::path::{Component, Path, PathBuf};

const MAX_KEY_LEN: usize = 160;

/// Check whether `value` matches a Windows reserved DOS device name (`CON`, `PRN`, `AUX`, `NUL`,
/// `COM0`..`COM9`, `LPT0`..`LPT9`), optionally followed by `.` and an extension.
pub fn is_windows_reserved_name(value: &str) -> bool {
    let base = value.split('.').next().unwrap_or("");
    let lower = base.to_ascii_lowercase();
    matches!(lower.as_str(), "con" | "prn" | "aux" | "nul")
        || (lower.len() == 4
            && (lower.starts_with("com") || lower.starts_with("lpt"))
            && lower.as_bytes()[3].is_ascii_digit())
}

/// Validate an instance directory / identifier key using the same boundary rules as the legacy launcher.
pub fn validate_instance_key(value: &str) -> Result<&str, &'static str> {
    if value.is_empty()
        || value.len() > MAX_KEY_LEN
        || !value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        || is_windows_reserved_name(value)
    {
        return Err("invalid_instance_key");
    }
    Ok(value)
}

/// Validate a Minecraft or modloader version string safely before displaying or indexing.
pub fn validate_public_version(value: &str) -> Result<&str, &'static str> {
    if value.is_empty()
        || value.len() > MAX_KEY_LEN
        || value.contains("..")
        || value.ends_with('.')
        || is_windows_reserved_name(value)
    {
        return Err("invalid_version");
    }
    let bytes = value.as_bytes();
    if !bytes[0].is_ascii_alphanumeric() {
        return Err("invalid_version");
    }
    if !bytes
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'+' | b'-'))
    {
        return Err("invalid_version");
    }
    Ok(value)
}

/// Resolve an untrusted portable path beneath `root` without allowing traversal.
///
/// Both `/` and `\` separators are treated as path separators so archive and metadata
/// paths behave consistently across platforms. The `root` itself is not a valid target.
pub fn resolve_contained_path(root: &Path, untrusted_path: &str) -> Result<PathBuf, &'static str> {
    if untrusted_path.is_empty() || untrusted_path.contains('\0') {
        return Err("invalid_path");
    }

    let portable = untrusted_path.replace('\\', "/");
    if portable.starts_with('/')
        || portable
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphabetic)
            && portable.as_bytes().get(1) == Some(&b':')
    {
        return Err("absolute_path");
    }

    let mut target = root.to_path_buf();
    let mut added = false;
    for segment in portable.split('/') {
        if segment.is_empty() || segment == "." {
            continue;
        }
        if segment == ".." || segment.contains(':') {
            return Err("path_escape");
        }
        if is_windows_reserved_name(segment) {
            return Err("reserved_name");
        }
        target.push(segment);
        added = true;
    }

    let normalized_root = root.components().collect::<PathBuf>();
    let normalized_target = target.components().collect::<PathBuf>();
    if !added
        || !normalized_target.starts_with(&normalized_root)
        || normalized_target == normalized_root
    {
        return Err("path_escape");
    }
    Ok(normalized_target)
}

/// Return `true` only when `path` exists as a regular directory and is NOT a symlink/junction.
pub fn is_regular_non_symlink_dir(path: &Path) -> bool {
    match std::fs::symlink_metadata(path) {
        Ok(meta) => meta.file_type().is_dir() && !meta.file_type().is_symlink(),
        Err(_) => false,
    }
}

/// Return `true` only when `path` exists as a regular file and is NOT a symlink.
pub fn is_regular_non_symlink_file(path: &Path) -> bool {
    match std::fs::symlink_metadata(path) {
        Ok(meta) => meta.file_type().is_file() && !meta.file_type().is_symlink(),
        Err(_) => false,
    }
}

/// Validate a user-supplied custom instances directory path.
///
/// Rejects empty values, NUL bytes, control characters, parent-directory (`..`) components,
/// and non-absolute paths so settings remain unambiguous and contained.
pub fn validate_custom_instances_dir(raw: &str) -> Result<PathBuf, &'static str> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') || trimmed.chars().any(char::is_control) {
        return Err("invalid_instances_dir");
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err("instances_dir_must_be_absolute");
    }
    if path
        .components()
        .any(|component| matches!(component, Component::ParentDir))
    {
        return Err("instances_dir_traversal_not_allowed");
    }
    Ok(path)
}

/// Locate the platform user-config/roaming base directory for LuminaMC without mutating disk.
fn lumina_app_root() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        if let Some(appdata) = std::env::var_os("APPDATA")
            && !appdata.is_empty()
        {
            return Some(PathBuf::from(appdata).join("LuminaMC"));
        }
        if let Some(profile) = std::env::var_os("USERPROFILE")
            && !profile.is_empty()
        {
            return Some(
                PathBuf::from(profile)
                    .join("AppData")
                    .join("Roaming")
                    .join("LuminaMC"),
            );
        }
        None
    }

    #[cfg(not(windows))]
    {
        if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME")
            && !xdg.is_empty()
        {
            return Some(PathBuf::from(xdg).join("LuminaMC"));
        }
        std::env::var_os("HOME")
            .filter(|home| !home.is_empty())
            .map(|home| PathBuf::from(home).join(".config").join("LuminaMC"))
    }
}

/// Default legacy Electron launcher data directory (`%APPDATA%\LuminaMC\LuminaData` on Windows).
pub fn default_legacy_data_dir() -> Option<PathBuf> {
    lumina_app_root().map(|root| root.join("LuminaData"))
}

/// Default legacy Electron instances directory (`%APPDATA%\LuminaMC\LuminaData\instances` on Windows).
pub fn default_legacy_instances_dir() -> Option<PathBuf> {
    default_legacy_data_dir().map(|data| data.join("instances"))
}

/// Default Rust-owned data directory (`%APPDATA%\LuminaMC\LuminaRust` on Windows).
pub fn default_rust_data_dir() -> Option<PathBuf> {
    lumina_app_root().map(|root| root.join("LuminaRust"))
}

/// Default Rust-owned instances directory (`%APPDATA%\LuminaMC\LuminaRust\instances` on Windows).
pub fn default_rust_instances_dir() -> Option<PathBuf> {
    default_rust_data_dir().map(|data| data.join("instances"))
}

/// Default Rust-owned settings file path (`%APPDATA%\LuminaMC\LuminaRust\settings.json` on Windows),
/// intentionally isolated from `LuminaData\config.json`.
pub fn default_rust_settings_path() -> Option<PathBuf> {
    default_rust_data_dir().map(|data| data.join("settings.json"))
}

/// Validate a portable relative path inside a Vanilla cache/instance directory.
///
/// Matches the strict `safeRel` rules from the legacy repair boundary:
/// - Forward slashes only, max 420 bytes, no empty segments, no `.` or `..`
/// - Each segment starts with `[a-zA-Z0-9_]` and contains only `[a-zA-Z0-9._+@~-]`
/// - Does not end with `.` or space, and is not a Windows reserved DOS device name
pub fn validate_safe_rel_path(rel: &str) -> Result<&str, &'static str> {
    if rel.is_empty() || rel.len() > 420 || rel.contains('\\') || rel.contains('\0') {
        return Err("unsafe_path");
    }
    for segment in rel.split('/') {
        let bytes = segment.as_bytes();
        let Some(&first) = bytes.first() else {
            return Err("unsafe_path");
        };
        if !(first.is_ascii_alphanumeric() || first == b'_') {
            return Err("unsafe_path");
        }
        if !bytes.iter().all(|b| {
            b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'+' | b'@' | b'~' | b'-')
        }) {
            return Err("unsafe_path");
        }
        if segment.ends_with('.') || segment.ends_with(' ') || is_windows_reserved_name(segment) {
            return Err("unsafe_path");
        }
    }
    Ok(rel)
}

/// Resolve `rel` beneath `root`, verifying every directory segment and the final target
/// are non-symlinks (and optionally creating missing parent directories).
pub fn resolve_safe_cache_path(
    root: &Path,
    rel: &str,
    create_parents: bool,
) -> Result<PathBuf, &'static str> {
    validate_safe_rel_path(rel)?;
    let target = resolve_contained_path(root, rel)?;

    let root_meta = std::fs::symlink_metadata(root).map_err(|_| "unsafe_path")?;
    if root_meta.file_type().is_symlink() || !root_meta.file_type().is_dir() {
        return Err("unsafe_path");
    }

    let segments: Vec<&str> = rel.split('/').collect();
    let mut current = root.to_path_buf();
    for dir_segment in &segments[..segments.len().saturating_sub(1)] {
        current.push(dir_segment);
        match std::fs::symlink_metadata(&current) {
            Ok(meta) => {
                if meta.file_type().is_symlink() || !meta.file_type().is_dir() {
                    return Err("unsafe_path");
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                if create_parents {
                    std::fs::create_dir(&current).map_err(|create_err| {
                        if create_err.kind() == std::io::ErrorKind::AlreadyExists {
                            "unsafe_path"
                        } else {
                            "filesystem"
                        }
                    })?;
                    let meta = std::fs::symlink_metadata(&current).map_err(|_| "unsafe_path")?;
                    if meta.file_type().is_symlink() || !meta.file_type().is_dir() {
                        return Err("unsafe_path");
                    }
                } else {
                    return Ok(target);
                }
            }
            Err(_) => return Err("unsafe_path"),
        }
    }

    if let Ok(meta) = std::fs::symlink_metadata(&target)
        && (meta.file_type().is_symlink() || !meta.file_type().is_file())
    {
        return Err("unsafe_path");
    }

    Ok(target)
}

/// Check whether `candidate` falls inside the legacy `LuminaData` directory.
pub fn is_inside_legacy_data_dir(candidate: &Path, legacy_data_dir: &Path) -> bool {
    let norm_candidate = normalize_for_prefix_check(candidate);
    let norm_legacy = normalize_for_prefix_check(legacy_data_dir);
    norm_candidate.starts_with(&norm_legacy)
}

fn normalize_for_prefix_check(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let text = path
            .to_string_lossy()
            .replace('/', "\\")
            .to_ascii_lowercase();
        PathBuf::from(text)
    }
    #[cfg(not(windows))]
    {
        path.components().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_nested_portable_paths() {
        assert_eq!(
            resolve_contained_path(Path::new("/launcher/instances"), r"profile\mods\sample.jar")
                .unwrap(),
            Path::new("/launcher/instances/profile/mods/sample.jar")
        );
        assert_eq!(
            resolve_contained_path(Path::new("/launcher/instances"), "profile/./options.txt")
                .unwrap(),
            Path::new("/launcher/instances/profile/options.txt")
        );
    }

    #[test]
    fn rejects_escape_absolute_unc_and_reserved_paths() {
        let root = Path::new("/launcher/instances");
        for value in [
            "",
            "../secret",
            r"a\..\secret",
            "/etc/passwd",
            r"\server\share\file",
            "C:/Windows/file",
            "C:relative.txt",
            "profile/file:stream",
            "profile/CON.txt",
            "profile/nul",
            "./",
            "a\0b",
        ] {
            assert!(
                resolve_contained_path(root, value).is_err(),
                "expected error for {value:?}"
            );
        }
    }

    #[test]
    fn validates_instance_keys_and_versions() {
        for ok_id in ["fixture-1", "import_copy", "-1234", "vanilla-latest-1-21-4"] {
            assert_eq!(validate_instance_key(ok_id).unwrap(), ok_id);
        }
        for bad_id in ["", "../escape", "con", "NUL", "com1", "bad name", "a/b"] {
            assert!(
                validate_instance_key(bad_id).is_err(),
                "expected invalid key for {bad_id:?}"
            );
        }

        for ok_ver in ["26.3", "1.21.1", "1.21.10-pre1", "23w12a", "0.27.1+build.2"] {
            assert_eq!(validate_public_version(ok_ver).unwrap(), ok_ver);
        }
        for bad_ver in ["", "version name", "1.21.", "1..21", ".hidden", "AUX"] {
            assert!(
                validate_public_version(bad_ver).is_err(),
                "expected invalid version for {bad_ver:?}"
            );
        }
    }

    #[test]
    fn validates_custom_instances_dir() {
        assert!(validate_custom_instances_dir("").is_err());
        assert!(validate_custom_instances_dir("relative/path").is_err());
        assert!(validate_custom_instances_dir("/tmp/../escape").is_err());
        assert!(validate_custom_instances_dir("/tmp/a\0b").is_err());
        #[cfg(windows)]
        {
            assert!(validate_custom_instances_dir(r"C:\Lumina\instances").is_ok());
            assert!(validate_custom_instances_dir(r"C:\Lumina\..\other").is_err());
        }
        #[cfg(not(windows))]
        {
            assert!(validate_custom_instances_dir("/tmp/lumina-instances").is_ok());
        }
    }

    #[test]
    fn detects_legacy_data_dir_overlap() {
        let legacy = Path::new("/Users/test/AppData/Roaming/LuminaMC/LuminaData");
        assert!(is_inside_legacy_data_dir(
            &legacy.join("config.json"),
            legacy
        ));
        assert!(!is_inside_legacy_data_dir(
            Path::new("/Users/test/AppData/Roaming/LuminaMC/LuminaRust/settings.json"),
            legacy
        ));
    }

    #[test]
    fn validates_safe_cache_relative_paths() {
        assert_eq!(
            validate_safe_rel_path("versions/1.21.4/1.21.4.jar").unwrap(),
            "versions/1.21.4/1.21.4.jar"
        );
        assert_eq!(
            validate_safe_rel_path("assets/objects/ab/ab1234").unwrap(),
            "assets/objects/ab/ab1234"
        );
        for unsafe_rel in [
            "",
            "../outside.jar",
            "versions\\1.21.4\\client.jar",
            "versions/1.21.4./client.jar",
            "versions/CON/client.jar",
            "versions//client.jar",
            "versions/1.21.4/file ",
        ] {
            assert!(
                validate_safe_rel_path(unsafe_rel).is_err(),
                "expected error for {unsafe_rel:?}"
            );
        }
    }
}
