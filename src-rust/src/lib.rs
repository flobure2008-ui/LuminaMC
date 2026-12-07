use napi_derive::napi;
use std::path::{Path, PathBuf};

#[napi]
pub fn resolve_contained_path_native(root: String, untrusted_path: String) -> napi::Result<String> {
    resolve_contained_path(Path::new(&root), &untrusted_path)
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(napi::Error::from_reason)
}

/// Resolve an untrusted portable path beneath `root` without allowing traversal.
///
/// Both slash styles are treated as separators so archive paths behave the same
/// on Windows, macOS, and Linux. The root itself is not a valid file target.
pub fn resolve_contained_path(root: &Path, untrusted_path: &str) -> Result<PathBuf, &'static str> {
    if untrusted_path.is_empty() || untrusted_path.contains('\0') {
        return Err("invalid_path");
    }

    let portable = untrusted_path.replace('\\', "/");
    if portable.starts_with('/') || portable.as_bytes().get(1) == Some(&b':') {
        return Err("absolute_path");
    }

    let mut target = root.to_path_buf();
    let mut added_component = false;
    for segment in portable.split('/') {
        if segment.is_empty() || segment == "." {
            continue;
        }
        if segment == ".." || segment.contains(':') {
            return Err("path_escape");
        }
        target.push(segment);
        added_component = true;
    }
    if !added_component {
        return Err("path_escape");
    }

    let root = root.components().collect::<PathBuf>();
    let normalized_target = target.components().collect::<PathBuf>();
    if !normalized_target.starts_with(&root) || normalized_target == root {
        return Err("path_escape");
    }
    Ok(normalized_target)
}

#[cfg(test)]
mod tests {
    use super::resolve_contained_path;
    use std::path::Path;

    #[test]
    fn accepts_nested_paths_and_normalizes_portable_separators() {
        assert_eq!(
            resolve_contained_path(Path::new("/launcher/instances"), r"profile\mods\sample.jar"),
            Ok(Path::new("/launcher/instances/profile/mods/sample.jar").to_path_buf())
        );
        assert_eq!(
            resolve_contained_path(Path::new("/launcher/instances"), "profile/./options.txt"),
            Ok(Path::new("/launcher/instances/profile/options.txt").to_path_buf())
        );
    }

    #[test]
    fn rejects_empty_absolute_and_drive_qualified_paths() {
        let root = Path::new("/launcher/instances");
        for value in ["", "/etc/passwd", r"\server\share\file", "C:/Windows/file"] {
            assert!(
                resolve_contained_path(root, value).is_err(),
                "accepted {value:?}"
            );
        }
    }

    #[test]
    fn rejects_traversal_and_alternate_stream_paths() {
        let root = Path::new("/launcher/instances");
        for value in [
            "../config.json",
            "profile/../../secret",
            r"profile\..\secret",
            "profile/file:stream",
        ] {
            assert!(
                resolve_contained_path(root, value).is_err(),
                "accepted {value:?}"
            );
        }
    }

    #[test]
    fn rejects_the_root_as_a_target() {
        assert!(resolve_contained_path(Path::new("/launcher/instances"), "./").is_err());
    }
}
