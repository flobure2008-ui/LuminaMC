use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::paths::{
    default_legacy_data_dir, is_inside_legacy_data_dir, is_regular_non_symlink_file,
    validate_custom_instances_dir, validate_instance_key,
};

pub const CURRENT_SETTINGS_SCHEMA_VERSION: u32 = 1;
pub const MIN_GLASS_INTENSITY: u8 = 8;
pub const MAX_GLASS_INTENSITY: u8 = 42;
pub const MIN_RAM_MB: u32 = 512;
pub const MAX_RAM_MB: u32 = 65_536;
const MAX_SETTINGS_JSON_BYTES: u64 = 256 * 1024;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum InterfaceStyle {
    #[default]
    Classic,
    Refined,
    Modrinth,
}

impl InterfaceStyle {
    pub const ALL: [Self; 3] = [Self::Classic, Self::Refined, Self::Modrinth];

    pub fn label(self) -> &'static str {
        match self {
            Self::Classic => "Classic",
            Self::Refined => "Refined",
            Self::Modrinth => "Modrinth",
        }
    }

    pub fn description(self) -> &'static str {
        match self {
            Self::Classic => "Original LuminaMC cosmic glass surface with vivid glow accents.",
            Self::Refined => "Calmer, quieter surfaces with crisp borders and balanced spacing.",
            Self::Modrinth => "Compact, structured layout inspired by the Modrinth desktop app.",
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemeAccent {
    #[default]
    Indigo,
    Cyan,
    Emerald,
    Rose,
    Violet,
}

impl ThemeAccent {
    pub const ALL: [Self; 5] = [
        Self::Indigo,
        Self::Cyan,
        Self::Emerald,
        Self::Rose,
        Self::Violet,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Self::Indigo => "Indigo Aether",
            Self::Cyan => "Cyan Glacial",
            Self::Emerald => "Pure Emerald",
            Self::Rose => "Neon Rose",
            Self::Violet => "Crystal Violet",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct RustLauncherSettings {
    pub schema_version: u32,
    pub interface_style: InterfaceStyle,
    pub theme_accent: ThemeAccent,
    pub glass_intensity: u8,
    pub animations_enabled: bool,
    pub min_ram_mb: u32,
    pub max_ram_mb: u32,
    pub custom_instances_dir: Option<String>,
    pub last_selected_instance_id: Option<String>,
}

impl Default for RustLauncherSettings {
    fn default() -> Self {
        Self {
            schema_version: CURRENT_SETTINGS_SCHEMA_VERSION,
            interface_style: InterfaceStyle::Classic,
            theme_accent: ThemeAccent::Indigo,
            glass_intensity: 24,
            animations_enabled: true,
            min_ram_mb: 2048,
            max_ram_mb: 4096,
            custom_instances_dir: None,
            last_selected_instance_id: None,
        }
    }
}

impl RustLauncherSettings {
    /// Normalize out-of-range or invalid user-supplied values safely.
    pub fn validate_and_normalize(&self) -> (Self, Vec<String>) {
        let mut warnings = Vec::new();
        let mut clean = self.clone();
        clean.schema_version = CURRENT_SETTINGS_SCHEMA_VERSION;

        let clamped_glass = clean
            .glass_intensity
            .clamp(MIN_GLASS_INTENSITY, MAX_GLASS_INTENSITY);
        if clamped_glass != clean.glass_intensity {
            warnings.push(format!(
                "Clamped glass intensity from {} to {}.",
                clean.glass_intensity, clamped_glass
            ));
            clean.glass_intensity = clamped_glass;
        }

        let clamped_min = clean.min_ram_mb.clamp(MIN_RAM_MB, MAX_RAM_MB);
        if clamped_min != clean.min_ram_mb {
            warnings.push(format!(
                "Clamped minimum RAM from {} MB to {} MB.",
                clean.min_ram_mb, clamped_min
            ));
            clean.min_ram_mb = clamped_min;
        }

        let clamped_max = clean.max_ram_mb.clamp(clean.min_ram_mb, MAX_RAM_MB);
        if clamped_max != clean.max_ram_mb {
            warnings.push(format!(
                "Adjusted maximum RAM from {} MB to {} MB (must be between min RAM and {} MB).",
                clean.max_ram_mb, clamped_max, MAX_RAM_MB
            ));
            clean.max_ram_mb = clamped_max;
        }

        if let Some(raw_dir) = clean.custom_instances_dir.take() {
            let trimmed = raw_dir.trim();
            if !trimmed.is_empty() {
                match validate_custom_instances_dir(trimmed) {
                    Ok(valid_path) => {
                        clean.custom_instances_dir =
                            Some(valid_path.to_string_lossy().into_owned());
                    }
                    Err(reason) => {
                        warnings.push(format!(
                            "Ignored invalid custom instances directory ({reason})."
                        ));
                    }
                }
            }
        }

        if let Some(raw_id) = clean.last_selected_instance_id.take() {
            let trimmed = raw_id.trim();
            if validate_instance_key(trimmed).is_ok() {
                clean.last_selected_instance_id = Some(trimmed.to_string());
            } else if !trimmed.is_empty() {
                warnings.push("Ignored invalid last selected instance ID.".to_string());
            }
        }

        (clean, warnings)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SettingsLoadOutcome {
    pub settings: RustLauncherSettings,
    pub existed_on_disk: bool,
    pub warnings: Vec<String>,
}

/// Load Rust-owned settings from `path` without touching legacy Electron configuration.
pub fn load_rust_settings(path: &Path) -> SettingsLoadOutcome {
    if !path.exists() {
        return SettingsLoadOutcome {
            settings: RustLauncherSettings::default(),
            existed_on_disk: false,
            warnings: Vec::new(),
        };
    }

    if !is_regular_non_symlink_file(path) {
        return SettingsLoadOutcome {
            settings: RustLauncherSettings::default(),
            existed_on_disk: false,
            warnings: vec![
                "Settings file is not a regular non-symlink file; using defaults.".to_string(),
            ],
        };
    }

    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return SettingsLoadOutcome {
            settings: RustLauncherSettings::default(),
            existed_on_disk: false,
            warnings: vec!["Could not inspect settings file metadata; using defaults.".to_string()],
        };
    };

    if meta.len() > MAX_SETTINGS_JSON_BYTES {
        return SettingsLoadOutcome {
            settings: RustLauncherSettings::default(),
            existed_on_disk: false,
            warnings: vec!["Settings file exceeded size limit; using defaults.".to_string()],
        };
    }

    let Ok(bytes) = std::fs::read(path) else {
        return SettingsLoadOutcome {
            settings: RustLauncherSettings::default(),
            existed_on_disk: false,
            warnings: vec!["Failed to read settings file; using defaults.".to_string()],
        };
    };

    match serde_json::from_slice::<RustLauncherSettings>(&bytes) {
        Ok(parsed) => {
            let (clean, warnings) = parsed.validate_and_normalize();
            SettingsLoadOutcome {
                settings: clean,
                existed_on_disk: true,
                warnings,
            }
        }
        Err(_) => SettingsLoadOutcome {
            settings: RustLauncherSettings::default(),
            existed_on_disk: true,
            warnings: vec!["Malformed settings JSON; using safe defaults.".to_string()],
        },
    }
}

/// Ensure `target` is never inside the legacy `LuminaData` folder and never a symlink.
pub fn validate_rust_settings_target(
    target: &Path,
    legacy_data_dir: Option<&Path>,
) -> Result<(), &'static str> {
    if target.file_name().is_none() {
        return Err("invalid_settings_path");
    }
    if let Some(legacy_dir) = legacy_data_dir
        && is_inside_legacy_data_dir(target, legacy_dir)
    {
        return Err("refused_legacy_data_dir_overwrite");
    }
    if let Ok(meta) = std::fs::symlink_metadata(target)
        && meta.file_type().is_symlink()
    {
        return Err("refused_symlink_settings_target");
    }
    Ok(())
}

/// Persist Rust-owned settings safely without touching legacy Electron configuration.
pub fn save_rust_settings(
    path: &Path,
    settings: &RustLauncherSettings,
) -> Result<RustLauncherSettings, String> {
    save_rust_settings_with_legacy_guard(path, settings, default_legacy_data_dir().as_deref())
}

pub fn save_rust_settings_with_legacy_guard(
    path: &Path,
    settings: &RustLauncherSettings,
    legacy_data_dir: Option<&Path>,
) -> Result<RustLauncherSettings, String> {
    validate_rust_settings_target(path, legacy_data_dir)
        .map_err(|code| format!("Refused to save settings: {code}"))?;

    let (clean, _) = settings.validate_and_normalize();
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "Settings path has no parent directory.".to_string())?;

    std::fs::create_dir_all(parent)
        .map_err(|err| format!("Failed to create Rust settings directory: {err}"))?;

    let payload = serde_json::to_string_pretty(&clean)
        .map_err(|err| format!("Failed to serialize Rust settings: {err}"))?;

    let temp_path: PathBuf = parent.join(format!(".settings-{}.tmp", std::process::id()));

    std::fs::write(&temp_path, payload.as_bytes())
        .map_err(|err| format!("Failed to write temporary settings file: {err}"))?;

    if path.exists() {
        std::fs::remove_file(path).map_err(|err| {
            let _ = std::fs::remove_file(&temp_path);
            format!("Failed to replace previous settings file: {err}")
        })?;
    }

    std::fs::rename(&temp_path, path).map_err(|err| {
        let _ = std::fs::remove_file(&temp_path);
        format!("Failed to finalize Rust settings file: {err}")
    })?;

    Ok(clean)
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
                "luminamc-settings-{prefix}-{}-{unique}",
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
    fn validates_and_clamps_settings_fields() {
        let raw = RustLauncherSettings {
            schema_version: 99,
            interface_style: InterfaceStyle::Modrinth,
            theme_accent: ThemeAccent::Emerald,
            glass_intensity: 200,
            animations_enabled: false,
            min_ram_mb: 16_384,
            max_ram_mb: 2048,
            custom_instances_dir: Some("relative/unsafe".to_string()),
            last_selected_instance_id: Some("../secret".to_string()),
        };

        let (clean, warnings) = raw.validate_and_normalize();
        assert_eq!(clean.schema_version, CURRENT_SETTINGS_SCHEMA_VERSION);
        assert_eq!(clean.interface_style, InterfaceStyle::Modrinth);
        assert_eq!(clean.theme_accent, ThemeAccent::Emerald);
        assert_eq!(clean.glass_intensity, MAX_GLASS_INTENSITY);
        assert_eq!(clean.min_ram_mb, 16_384);
        assert_eq!(clean.max_ram_mb, 16_384);
        assert_eq!(clean.custom_instances_dir, None);
        assert_eq!(clean.last_selected_instance_id, None);
        assert_eq!(warnings.len(), 4);
    }

    #[test]
    fn saves_and_reloads_rust_settings_without_touching_legacy_config() {
        let temp = TempDirGuard::new("roundtrip");
        let legacy_dir = temp.0.join("LuminaData");
        let legacy_config = legacy_dir.join("config.json");
        std::fs::create_dir_all(&legacy_dir).unwrap();
        std::fs::write(&legacy_config, b"{\"legacy\":true}").unwrap();

        let rust_settings = temp.0.join("LuminaRust").join("settings.json");
        let initial = RustLauncherSettings {
            interface_style: InterfaceStyle::Refined,
            theme_accent: ThemeAccent::Cyan,
            glass_intensity: 18,
            animations_enabled: false,
            min_ram_mb: 2048,
            max_ram_mb: 6144,
            custom_instances_dir: None,
            last_selected_instance_id: Some("fabric-ultra-1-21-1".to_string()),
            ..RustLauncherSettings::default()
        };

        let saved =
            save_rust_settings_with_legacy_guard(&rust_settings, &initial, Some(&legacy_dir))
                .unwrap();
        assert_eq!(saved.interface_style, InterfaceStyle::Refined);

        let loaded = load_rust_settings(&rust_settings);
        assert!(loaded.existed_on_disk);
        assert!(loaded.warnings.is_empty());
        assert_eq!(loaded.settings, saved);

        // Legacy config remains completely untouched
        assert_eq!(
            std::fs::read_to_string(&legacy_config).unwrap(),
            "{\"legacy\":true}"
        );
    }

    #[test]
    fn refuses_to_write_inside_legacy_data_directory() {
        let temp = TempDirGuard::new("guard");
        let legacy_dir = temp.0.join("LuminaData");
        let forbidden = legacy_dir.join("config.json");
        let err = save_rust_settings_with_legacy_guard(
            &forbidden,
            &RustLauncherSettings::default(),
            Some(&legacy_dir),
        )
        .unwrap_err();
        assert!(err.contains("refused_legacy_data_dir_overwrite"));
        assert!(!forbidden.exists());
    }

    #[test]
    fn handles_missing_or_corrupt_settings_safely() {
        let temp = TempDirGuard::new("corrupt");
        let missing = temp.0.join("missing.json");
        let outcome = load_rust_settings(&missing);
        assert!(!outcome.existed_on_disk);
        assert_eq!(outcome.settings, RustLauncherSettings::default());

        let corrupt = temp.0.join("corrupt.json");
        std::fs::write(&corrupt, b"{not valid json").unwrap();
        let outcome = load_rust_settings(&corrupt);
        assert!(outcome.existed_on_disk);
        assert_eq!(outcome.settings, RustLauncherSettings::default());
        assert!(!outcome.warnings.is_empty());
    }
}
