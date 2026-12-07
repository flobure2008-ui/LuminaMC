use std::path::{Path, PathBuf};

use serde::Deserialize;

use crate::paths::{
    is_regular_non_symlink_dir, is_regular_non_symlink_file, validate_instance_key,
    validate_public_version,
};

const MAX_INSTANCE_JSON_BYTES: u64 = 2 * 1024 * 1024;
const MAX_DISPLAY_TEXT_LEN: usize = 280;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct InstanceCounts {
    pub mods: usize,
    pub shaders: usize,
    pub resourcepacks: usize,
    pub datapacks: usize,
    pub worlds: usize,
    pub screenshots: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InstanceSummary {
    pub id: String,
    pub name: String,
    pub mc_version: String,
    pub loader: String,
    pub loader_version: String,
    pub icon: String,
    pub accent_color: String,
    pub description: String,
    pub min_ram_mb: u32,
    pub max_ram_mb: u32,
    pub playtime_minutes: u32,
    pub last_played: Option<String>,
    pub created_at: Option<String>,
    pub is_installed: bool,
    pub counts: InstanceCounts,
    pub instance_dir: PathBuf,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InstanceScanResult {
    pub root_path: PathBuf,
    pub root_exists: bool,
    pub instances: Vec<InstanceSummary>,
    pub skipped_entries: usize,
    pub diagnostic: Option<String>,
}

/// Strictly presentation-only schema for `instance.json`.
///
/// Account credentials, tokens, and launcher secrets are intentionally absent
/// and never deserialized or retained.
#[derive(Debug, Deserialize)]
struct RawInstanceMetadata {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(rename = "mcVersion", default)]
    mc_version: String,
    #[serde(default)]
    loader: String,
    #[serde(rename = "loaderVersion", default)]
    loader_version: String,
    #[serde(default)]
    icon: String,
    #[serde(rename = "accentColor", default)]
    accent_color: String,
    #[serde(default)]
    description: String,
    #[serde(rename = "minRamMb", default)]
    min_ram_mb: u32,
    #[serde(rename = "maxRamMb", default)]
    max_ram_mb: u32,
    #[serde(rename = "playtimeMinutes", default)]
    playtime_minutes: u32,
    #[serde(rename = "lastPlayed", default)]
    last_played: Option<String>,
    #[serde(rename = "createdAt", default)]
    created_at: Option<String>,
    #[serde(default)]
    installed: Option<bool>,
    #[serde(rename = "installedSignature", default)]
    installed_signature: Option<String>,
}

fn sanitize_display_text(value: &str, max_len: usize) -> String {
    value
        .chars()
        .filter(|ch| !ch.is_control() || *ch == ' ')
        .take(max_len)
        .collect::<String>()
        .trim()
        .to_string()
}

fn normalize_loader(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "fabric" => "fabric",
        "neoforge" => "neoforge",
        "forge" => "forge",
        "quilt" => "quilt",
        _ => "vanilla",
    }
    .to_string()
}

fn sanitize_hex_color(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() == 7
        && trimmed.starts_with('#')
        && trimmed[1..].bytes().all(|b| b.is_ascii_hexdigit())
    {
        trimmed.to_string()
    } else {
        "#6366f1".to_string()
    }
}

fn expected_signature(mc_version: &str, loader: &str, loader_version: &str) -> String {
    format!("{mc_version}:{loader}:{loader_version}")
}

fn count_matching_files_readonly(dir: &Path, extensions: &[&str]) -> usize {
    if !is_regular_non_symlink_dir(dir) {
        return 0;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|entry| {
            let Ok(ft) = entry.file_type() else {
                return false;
            };
            if !ft.is_file() || ft.is_symlink() {
                return false;
            }
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            extensions.iter().any(|ext| name.ends_with(ext))
        })
        .count()
}

fn count_world_dirs_readonly(saves_dir: &Path) -> usize {
    if !is_regular_non_symlink_dir(saves_dir) {
        return 0;
    }
    let Ok(entries) = std::fs::read_dir(saves_dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|entry| {
            entry
                .file_type()
                .is_ok_and(|ft| ft.is_dir() && !ft.is_symlink())
        })
        .count()
}

fn read_counts_readonly(instance_dir: &Path) -> InstanceCounts {
    InstanceCounts {
        mods: count_matching_files_readonly(&instance_dir.join("mods"), &[".jar", ".jar.disabled"]),
        shaders: count_matching_files_readonly(
            &instance_dir.join("shaderpacks"),
            &[".zip", ".zip.disabled"],
        ),
        resourcepacks: count_matching_files_readonly(
            &instance_dir.join("resourcepacks"),
            &[".zip", ".zip.disabled"],
        ),
        datapacks: count_matching_files_readonly(
            &instance_dir.join("datapacks"),
            &[".zip", ".zip.disabled"],
        ),
        worlds: count_world_dirs_readonly(&instance_dir.join("saves")),
        screenshots: count_matching_files_readonly(
            &instance_dir.join("screenshots"),
            &[".png", ".jpg", ".jpeg"],
        ),
    }
}

/// Parse and validate one `instance.json` file without mutating the filesystem.
fn parse_instance_dir_readonly(dir_name: &str, instance_dir: &Path) -> Option<InstanceSummary> {
    if validate_instance_key(dir_name).is_err() || !is_regular_non_symlink_dir(instance_dir) {
        return None;
    }

    let meta_path = instance_dir.join("instance.json");
    if !is_regular_non_symlink_file(&meta_path) {
        return None;
    }

    let file_meta = std::fs::symlink_metadata(&meta_path).ok()?;
    if file_meta.len() > MAX_INSTANCE_JSON_BYTES {
        return None;
    }

    let bytes = std::fs::read(&meta_path).ok()?;
    let raw: RawInstanceMetadata = serde_json::from_slice(&bytes).ok()?;

    let id = if validate_instance_key(raw.id.trim()).is_ok() {
        raw.id.trim().to_string()
    } else {
        dir_name.to_string()
    };

    let name = {
        let cleaned = sanitize_display_text(&raw.name, 80);
        if cleaned.is_empty() {
            id.clone()
        } else {
            cleaned
        }
    };

    let mc_version = match validate_public_version(raw.mc_version.trim()) {
        Ok(valid) => valid.to_string(),
        Err(_) => "unknown".to_string(),
    };

    let loader = normalize_loader(&raw.loader);
    let loader_version = match validate_public_version(raw.loader_version.trim()) {
        Ok(valid) => valid.to_string(),
        Err(_) => String::new(),
    };

    let min_ram_mb = raw.min_ram_mb.clamp(512, 65_536);
    let max_ram_mb = raw.max_ram_mb.clamp(min_ram_mb, 65_536);

    let signature_matches = match raw.installed_signature.as_deref() {
        Some(sig) => sig == expected_signature(&mc_version, &loader, &loader_version),
        None => true,
    };
    let is_installed = raw.installed == Some(true) && mc_version != "unknown" && signature_matches;

    let counts = read_counts_readonly(instance_dir);

    Some(InstanceSummary {
        id,
        name,
        mc_version,
        loader,
        loader_version,
        icon: sanitize_display_text(&raw.icon, 32),
        accent_color: sanitize_hex_color(&raw.accent_color),
        description: sanitize_display_text(&raw.description, MAX_DISPLAY_TEXT_LEN),
        min_ram_mb,
        max_ram_mb,
        playtime_minutes: raw.playtime_minutes,
        last_played: raw
            .last_played
            .map(|s| sanitize_display_text(&s, 48))
            .filter(|s| !s.is_empty()),
        created_at: raw
            .created_at
            .map(|s| sanitize_display_text(&s, 48))
            .filter(|s| !s.is_empty()),
        is_installed,
        counts,
        instance_dir: instance_dir.to_path_buf(),
    })
}

/// Scan an instances root directory strictly read-only.
///
/// Never creates missing directories, never modifies existing files, skips symlinks/junctions,
/// and never reads account/config files.
pub fn scan_instances_readonly(root: &Path) -> InstanceScanResult {
    if !root.exists() {
        return InstanceScanResult {
            root_path: root.to_path_buf(),
            root_exists: false,
            instances: Vec::new(),
            skipped_entries: 0,
            diagnostic: Some(
                "Instances directory does not exist yet (read-only mode did not create it)."
                    .to_string(),
            ),
        };
    }

    if !is_regular_non_symlink_dir(root) {
        return InstanceScanResult {
            root_path: root.to_path_buf(),
            root_exists: false,
            instances: Vec::new(),
            skipped_entries: 0,
            diagnostic: Some(
                "Instances path is not a regular non-symlink directory; skipped for safety."
                    .to_string(),
            ),
        };
    }

    let entries = match std::fs::read_dir(root) {
        Ok(entries) => entries,
        Err(_) => {
            return InstanceScanResult {
                root_path: root.to_path_buf(),
                root_exists: true,
                instances: Vec::new(),
                skipped_entries: 0,
                diagnostic: Some(
                    "Unable to list instances directory (permission or I/O error).".to_string(),
                ),
            };
        }
    };

    let mut instances = Vec::new();
    let mut skipped_entries = 0usize;

    for entry in entries.flatten() {
        let entry_path = entry.path();
        let Ok(file_type) = entry.file_type() else {
            skipped_entries += 1;
            continue;
        };
        if !file_type.is_dir() || file_type.is_symlink() {
            skipped_entries += 1;
            continue;
        }
        let dir_name = entry.file_name().to_string_lossy().into_owned();
        if let Some(summary) = parse_instance_dir_readonly(&dir_name, &entry_path) {
            instances.push(summary);
        } else {
            skipped_entries += 1;
        }
    }

    // Sort most recently played first, then createdAt descending, then name ascending.
    instances.sort_by(|a, b| {
        b.last_played
            .cmp(&a.last_played)
            .then_with(|| b.created_at.cmp(&a.created_at))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    InstanceScanResult {
        root_path: root.to_path_buf(),
        root_exists: true,
        instances,
        skipped_entries,
        diagnostic: None,
    }
}

/// Convenience helper preserving the simple `Vec<InstanceSummary>` return signature.
pub fn read_instance_summaries(path: &Path) -> Vec<InstanceSummary> {
    scan_instances_readonly(path).instances
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(1);

    struct TempDirGuard(PathBuf);

    impl TempDirGuard {
        fn new(prefix: &str) -> Self {
            let unique = COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "luminamc-core-{prefix}-{}-{unique}",
                std::process::id()
            ));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn parses_instance_metadata_and_counts_readonly_without_mutating_disk() {
        let temp = TempDirGuard::new("instances");
        let inst_dir = temp.0.join("fabric-1-21-1");
        std::fs::create_dir_all(inst_dir.join("mods")).unwrap();
        std::fs::create_dir_all(inst_dir.join("saves").join("SurvivalWorld")).unwrap();
        std::fs::write(inst_dir.join("mods").join("sodium.jar"), b"jar").unwrap();
        std::fs::write(inst_dir.join("mods").join("iris.jar.disabled"), b"jar").unwrap();
        std::fs::write(
            inst_dir.join("instance.json"),
            r##"{
              "id": "fabric-1-21-1",
              "name": "Sodium & Iris",
              "mcVersion": "1.21.1",
              "loader": "fabric",
              "loaderVersion": "0.16.10",
              "accentColor": "#38bdf8",
              "description": "Fast shader profile",
              "minRamMb": 2048,
              "maxRamMb": 6144,
              "playtimeMinutes": 45,
              "installed": true,
              "installedSignature": "1.21.1:fabric:0.16.10",
              "accessToken": "should-never-appear"
            }"##,
        )
        .unwrap();

        let scan = scan_instances_readonly(&temp.0);
        assert!(scan.root_exists);
        assert_eq!(scan.instances.len(), 1);
        let inst = &scan.instances[0];
        assert_eq!(inst.id, "fabric-1-21-1");
        assert_eq!(inst.name, "Sodium & Iris");
        assert_eq!(inst.mc_version, "1.21.1");
        assert_eq!(inst.loader, "fabric");
        assert_eq!(inst.loader_version, "0.16.10");
        assert_eq!(inst.accent_color, "#38bdf8");
        assert_eq!(inst.max_ram_mb, 6144);
        assert!(inst.is_installed);
        assert_eq!(inst.counts.mods, 2);
        assert_eq!(inst.counts.worlds, 1);
        assert_eq!(inst.counts.shaders, 0);
        // Verify missing folders were NOT created during read-only scan
        assert!(!inst_dir.join("shaderpacks").exists());
        assert!(!inst_dir.join("resourcepacks").exists());

        let debug_repr = format!("{inst:?}");
        assert!(!debug_repr.contains("should-never-appear"));
    }

    #[test]
    fn skips_invalid_keys_and_nonexistent_roots_without_creating_directories() {
        let temp = TempDirGuard::new("skip-invalid");
        let missing = temp.0.join("does-not-exist");
        let missing_scan = scan_instances_readonly(&missing);
        assert!(!missing_scan.root_exists);
        assert!(!missing.exists());

        let reserved_dir = temp.0.join("CON");
        let _ = std::fs::create_dir_all(&reserved_dir);
        let bad_dir = temp.0.join("invalid name");
        std::fs::create_dir_all(&bad_dir).unwrap();
        std::fs::write(bad_dir.join("instance.json"), r#"{"name":"Bad"}"#).unwrap();

        let scan = scan_instances_readonly(&temp.0);
        assert_eq!(scan.instances.len(), 0);
        assert!(scan.skipped_entries >= 1);
    }

    #[test]
    fn clamps_ram_and_sanitizes_corrupt_fields() {
        let temp = TempDirGuard::new("clamp");
        let inst_dir = temp.0.join("vanilla-test");
        std::fs::create_dir_all(&inst_dir).unwrap();
        std::fs::write(
            inst_dir.join("instance.json"),
            r#"{
              "id": "vanilla-test",
              "name": "  Vanilla\nTest  ",
              "mcVersion": "../evil",
              "loader": "unknown_loader",
              "accentColor": "not-a-hex",
              "minRamMb": 128,
              "maxRamMb": 64,
              "installed": true
            }"#,
        )
        .unwrap();

        let list = read_instance_summaries(&temp.0);
        assert_eq!(list.len(), 1);
        let inst = &list[0];
        assert_eq!(inst.mc_version, "unknown");
        assert_eq!(inst.loader, "vanilla");
        assert_eq!(inst.accent_color, "#6366f1");
        assert_eq!(inst.min_ram_mb, 512);
        assert_eq!(inst.max_ram_mb, 512);
        assert!(!inst.is_installed);
        assert_eq!(inst.name, "VanillaTest");
    }
}
