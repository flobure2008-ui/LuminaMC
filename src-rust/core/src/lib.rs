pub mod instances;
pub mod java;
pub mod paths;
pub mod settings;
pub mod vanilla_install;

pub use instances::{
    InstanceCounts, InstanceScanResult, InstanceSummary, read_instance_summaries,
    scan_instances_readonly,
};
pub use java::{discover_java_candidates, discover_java_from_environment};
pub use paths::{
    default_legacy_data_dir, default_legacy_instances_dir, default_rust_data_dir,
    default_rust_instances_dir, default_rust_settings_path, is_inside_legacy_data_dir,
    is_regular_non_symlink_dir, is_regular_non_symlink_file, resolve_contained_path,
    resolve_safe_cache_path, validate_custom_instances_dir, validate_instance_key,
    validate_public_version, validate_safe_rel_path,
};
pub use settings::{
    CURRENT_SETTINGS_SCHEMA_VERSION, InterfaceStyle, MAX_GLASS_INTENSITY, MAX_RAM_MB,
    MIN_GLASS_INTENSITY, MIN_RAM_MB, RustLauncherSettings, SettingsLoadOutcome, ThemeAccent,
    load_rust_settings, save_rust_settings, save_rust_settings_with_legacy_guard,
};
pub use vanilla_install::{
    APPROVED_VANILLA_HOSTS, HttpTransport, InstallProgress, InstallStage, MOJANG_MANIFEST_URL,
    MojangVersionEntry, UreqTransport, VanillaError, VanillaErrorKind, VanillaInstallOptions,
    VanillaInstallReport, create_vanilla_instance, fetch_version_catalog,
    install_or_repair_vanilla, validate_approved_https_url,
};
