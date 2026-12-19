use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, TryRecvError};

use luminamc_core::{
    InstanceScanResult, InstanceSummary, InterfaceStyle, MAX_RAM_MB, MIN_RAM_MB,
    MojangVersionEntry, RustLauncherSettings, ThemeAccent, UreqTransport, VanillaErrorKind,
    VanillaInstallOptions, VanillaInstallReport, create_vanilla_instance,
    default_legacy_instances_dir, default_rust_instances_dir, default_rust_settings_path,
    fetch_version_catalog, install_or_repair_vanilla, load_rust_settings, save_rust_settings,
    scan_instances_readonly, validate_custom_instances_dir, validate_instance_key,
    validate_public_version,
};

pub const NOT_MIGRATED_LEGACY_NOTE: &str =
    "Not migrated yet. Use the existing Electron LuminaMC launcher for this action.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NavScreen {
    Home,
    Instances,
    Settings,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SettingsSection {
    Appearance,
    General,
    Migration,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InstanceOrigin {
    RustWorkspace,
    LegacyLuminaData,
    CustomDirectory,
}

impl InstanceOrigin {
    pub fn badge(self) -> &'static str {
        match self {
            Self::RustWorkspace => "Rust Workspace",
            Self::LegacyLuminaData => "Legacy LuminaData",
            Self::CustomDirectory => "Custom Dir",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StatusNotice {
    pub is_error: bool,
    pub message: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CatalogStatus {
    Idle,
    Loading,
    Loaded,
    Failed(String),
}

#[derive(Clone, Debug)]
pub enum InstallTaskState {
    Idle,
    Running {
        instance_id: String,
        instance_name: String,
        mc_version: String,
        progress: luminamc_core::InstallProgress,
        cancel: Arc<AtomicBool>,
    },
    Succeeded {
        instance_id: String,
        report: VanillaInstallReport,
    },
    Canceled {
        instance_id: String,
        message: String,
    },
    Failed {
        instance_id: String,
        error: String,
    },
}

impl InstallTaskState {
    pub fn is_running(&self) -> bool {
        matches!(self, Self::Running { .. })
    }
}

enum InstallWorkerEvent {
    Progress(luminamc_core::InstallProgress),
    Finished(Result<VanillaInstallReport, (VanillaErrorKind, String)>),
}

pub struct LauncherAppState {
    pub active_screen: NavScreen,
    pub settings_section: SettingsSection,
    pub settings_path: PathBuf,
    pub rust_instances_dir: PathBuf,
    pub legacy_instances_dir: PathBuf,
    pub settings: RustLauncherSettings,
    pub settings_existed_on_disk: bool,
    pub custom_dir_draft: String,
    pub min_ram_draft: u32,
    pub max_ram_draft: u32,
    pub instance_scan: InstanceScanResult,
    pub instance_origins: HashMap<String, InstanceOrigin>,
    pub selected_instance_id: Option<String>,
    pub instance_search: String,
    pub status_notice: Option<StatusNotice>,

    // Slice 2: Mojang catalog + Vanilla install/repair
    pub java_candidates: Option<Vec<PathBuf>>,
    pub show_create_vanilla_panel: bool,
    pub new_instance_name: String,
    pub selected_catalog_version: String,
    pub catalog_releases_only: bool,
    pub catalog_versions: Vec<MojangVersionEntry>,
    pub catalog_status: CatalogStatus,
    catalog_rx: Option<Receiver<Result<Vec<MojangVersionEntry>, String>>>,
    pub allow_legacy_repair_opt_in: bool,
    pub install_state: InstallTaskState,
    install_rx: Option<Receiver<InstallWorkerEvent>>,
}

impl LauncherAppState {
    /// Initialize application state from the default platform paths in strict read-only mode
    /// for legacy launcher data.
    pub fn load_default() -> Self {
        let settings_path = default_rust_settings_path()
            .unwrap_or_else(|| PathBuf::from("LuminaRust").join("settings.json"));
        let rust_instances_dir = default_rust_instances_dir()
            .unwrap_or_else(|| PathBuf::from("LuminaRust").join("instances"));
        let legacy_instances_dir = default_legacy_instances_dir()
            .unwrap_or_else(|| PathBuf::from("LuminaData").join("instances"));
        Self::load_from_paths_with_rust_root(
            settings_path,
            rust_instances_dir,
            legacy_instances_dir,
        )
    }

    /// Initialize application state from explicit paths (used in Slice 1 tests).
    #[cfg(test)]
    pub fn load_from_paths(settings_path: PathBuf, legacy_instances_dir: PathBuf) -> Self {
        let rust_instances_dir = settings_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join("instances");
        Self::load_from_paths_with_rust_root(
            settings_path,
            rust_instances_dir,
            legacy_instances_dir,
        )
    }

    pub fn load_from_paths_with_rust_root(
        settings_path: PathBuf,
        rust_instances_dir: PathBuf,
        legacy_instances_dir: PathBuf,
    ) -> Self {
        let loaded = load_rust_settings(&settings_path);
        let settings = loaded.settings;

        let (instance_scan, instance_origins) =
            scan_all_instances_readonly(&settings, &rust_instances_dir, &legacy_instances_dir);

        let selected_instance_id = pick_initial_instance(&settings, &instance_scan.instances);
        let status_notice = loaded.warnings.first().map(|warning| StatusNotice {
            is_error: false,
            message: warning.clone(),
        });

        Self {
            active_screen: NavScreen::Home,
            settings_section: SettingsSection::Appearance,
            settings_path,
            rust_instances_dir,
            legacy_instances_dir,
            custom_dir_draft: settings.custom_instances_dir.clone().unwrap_or_default(),
            min_ram_draft: settings.min_ram_mb,
            max_ram_draft: settings.max_ram_mb,
            settings_existed_on_disk: loaded.existed_on_disk,
            settings,
            instance_scan,
            instance_origins,
            selected_instance_id,
            instance_search: String::new(),
            status_notice,
            java_candidates: None,
            show_create_vanilla_panel: false,
            new_instance_name: String::new(),
            selected_catalog_version: "1.21.4".to_string(),
            catalog_releases_only: true,
            catalog_versions: Vec::new(),
            catalog_status: CatalogStatus::Idle,
            catalog_rx: None,
            allow_legacy_repair_opt_in: false,
            install_state: InstallTaskState::Idle,
            install_rx: None,
        }
    }

    pub fn active_instances_root(&self) -> PathBuf {
        resolve_custom_dir(&self.settings).unwrap_or_else(|| self.rust_instances_dir.clone())
    }

    pub fn selected_instance_origin(&self) -> Option<InstanceOrigin> {
        let id = self.selected_instance_id.as_deref()?;
        self.instance_origins.get(id).copied()
    }

    pub fn instance_origin(&self, id: &str) -> InstanceOrigin {
        self.instance_origins
            .get(id)
            .copied()
            .unwrap_or(InstanceOrigin::RustWorkspace)
    }

    pub fn refresh_instances(&mut self) {
        let (scan, origins) = scan_all_instances_readonly(
            &self.settings,
            &self.rust_instances_dir,
            &self.legacy_instances_dir,
        );
        self.instance_scan = scan;
        self.instance_origins = origins;
        let still_present = self.selected_instance_id.as_ref().is_some_and(|selected| {
            self.instance_scan
                .instances
                .iter()
                .any(|inst| &inst.id == selected)
        });
        if !still_present {
            self.selected_instance_id =
                pick_initial_instance(&self.settings, &self.instance_scan.instances);
        }
    }

    pub fn refresh_instances_with_notice(&mut self) {
        self.refresh_instances();
        self.status_notice = Some(StatusNotice {
            is_error: false,
            message: format!(
                "Read-only scan complete: {} instance(s) discovered.",
                self.instance_scan.instances.len()
            ),
        });
    }

    pub fn filtered_instances(&self) -> Vec<&InstanceSummary> {
        let query = self.instance_search.trim().to_ascii_lowercase();
        if query.is_empty() {
            return self.instance_scan.instances.iter().collect();
        }
        self.instance_scan
            .instances
            .iter()
            .filter(|inst| {
                inst.name.to_ascii_lowercase().contains(&query)
                    || inst.id.to_ascii_lowercase().contains(&query)
                    || inst.mc_version.to_ascii_lowercase().contains(&query)
                    || inst.loader.to_ascii_lowercase().contains(&query)
            })
            .collect()
    }

    pub fn filtered_catalog_versions(&self) -> Vec<&MojangVersionEntry> {
        self.catalog_versions
            .iter()
            .filter(|entry| !self.catalog_releases_only || entry.version_type == "release")
            .collect()
    }

    pub fn selected_instance(&self) -> Option<&InstanceSummary> {
        let target_id = self.selected_instance_id.as_deref()?;
        self.instance_scan
            .instances
            .iter()
            .find(|inst| inst.id == target_id)
            .or_else(|| self.instance_scan.instances.first())
    }

    pub fn select_instance(&mut self, id: &str) {
        if validate_instance_key(id).is_err() {
            return;
        }
        if self.instance_scan.instances.iter().any(|i| i.id == id) {
            self.selected_instance_id = Some(id.to_string());
            self.allow_legacy_repair_opt_in = false;
            if self.settings.last_selected_instance_id.as_deref() != Some(id) {
                self.settings.last_selected_instance_id = Some(id.to_string());
                self.persist_settings_quietly();
            }
        }
    }

    pub fn set_interface_style(&mut self, style: InterfaceStyle) {
        if self.settings.interface_style == style {
            return;
        }
        self.settings.interface_style = style;
        self.persist_settings_with_notice(&format!(
            "Saved {} interface style to Rust settings.",
            style.label()
        ));
    }

    pub fn set_theme_accent(&mut self, accent: ThemeAccent) {
        if self.settings.theme_accent == accent {
            return;
        }
        self.settings.theme_accent = accent;
        self.persist_settings_with_notice(&format!("Saved {} accent color.", accent.label()));
    }

    pub fn set_glass_intensity(&mut self, intensity: u8) {
        let clamped = intensity.clamp(
            luminamc_core::MIN_GLASS_INTENSITY,
            luminamc_core::MAX_GLASS_INTENSITY,
        );
        if self.settings.glass_intensity == clamped {
            return;
        }
        self.settings.glass_intensity = clamped;
        self.persist_settings_quietly();
    }

    pub fn set_animations_enabled(&mut self, enabled: bool) {
        if self.settings.animations_enabled == enabled {
            return;
        }
        self.settings.animations_enabled = enabled;
        self.persist_settings_with_notice(if enabled {
            "Enabled subtle UI transitions."
        } else {
            "Reduced UI transitions."
        });
    }

    pub fn apply_general_preferences(&mut self) {
        let min_ram = self.min_ram_draft.clamp(MIN_RAM_MB, MAX_RAM_MB);
        let max_ram = self.max_ram_draft.clamp(min_ram, MAX_RAM_MB);
        self.min_ram_draft = min_ram;
        self.max_ram_draft = max_ram;

        let trimmed_dir = self.custom_dir_draft.trim();
        let next_custom_dir = if trimmed_dir.is_empty() {
            None
        } else {
            match validate_custom_instances_dir(trimmed_dir) {
                Ok(valid) => Some(valid.to_string_lossy().into_owned()),
                Err(code) => {
                    self.status_notice = Some(StatusNotice {
                        is_error: true,
                        message: format!("Invalid custom instances path ({code})."),
                    });
                    return;
                }
            }
        };

        self.settings.min_ram_mb = min_ram;
        self.settings.max_ram_mb = max_ram;
        self.settings.custom_instances_dir = next_custom_dir;

        self.persist_settings_with_notice("Saved Rust memory and path preferences.");
        self.refresh_instances();
    }

    pub fn clear_custom_instances_dir(&mut self) {
        self.custom_dir_draft.clear();
        self.settings.custom_instances_dir = None;
        self.persist_settings_with_notice("Restored default Rust & read-only legacy paths.");
        self.refresh_instances();
    }

    pub fn reset_rust_settings(&mut self) {
        let preserved_selection = self.selected_instance_id.clone();
        self.settings = RustLauncherSettings {
            last_selected_instance_id: preserved_selection,
            ..RustLauncherSettings::default()
        };
        self.custom_dir_draft.clear();
        self.min_ram_draft = self.settings.min_ram_mb;
        self.max_ram_draft = self.settings.max_ram_mb;
        self.persist_settings_with_notice("Reset Rust launcher settings to defaults.");
        self.refresh_instances();
    }

    pub fn start_fetch_version_catalog(&mut self) {
        if self.catalog_status == CatalogStatus::Loading {
            return;
        }
        self.catalog_status = CatalogStatus::Loading;
        let (tx, rx) = mpsc::channel();
        self.catalog_rx = Some(rx);

        std::thread::spawn(move || {
            let transport = UreqTransport::new();
            let cancel = AtomicBool::new(false);
            let res = fetch_version_catalog(&transport, &cancel).map_err(|err| err.message);
            let _ = tx.send(res);
        });
    }

    pub fn start_create_and_install_vanilla(&mut self) {
        if resolve_custom_dir(&self.settings).is_some() {
            self.status_notice = Some(StatusNotice {
                is_error: true,
                message: "Switch from the custom directory to the default view before creating a Rust-owned instance.".to_string(),
            });
            return;
        }
        if self.install_state.is_running() {
            self.status_notice = Some(StatusNotice {
                is_error: true,
                message: "Another Vanilla install or repair operation is already running."
                    .to_string(),
            });
            return;
        }

        let version = self.selected_catalog_version.trim().to_string();
        if validate_public_version(&version).is_err() {
            self.status_notice = Some(StatusNotice {
                is_error: true,
                message: format!("Invalid Vanilla Minecraft version: '{version}'."),
            });
            return;
        }

        // New experimental instances always stay in the Rust-owned workspace.
        let target_root = self.rust_instances_dir.clone();

        let created = match create_vanilla_instance(
            &target_root,
            &self.new_instance_name,
            &version,
            self.settings.min_ram_mb,
            self.settings.max_ram_mb,
        ) {
            Ok(inst) => inst,
            Err(err) => {
                self.status_notice = Some(StatusNotice {
                    is_error: true,
                    message: err.message,
                });
                return;
            }
        };

        self.show_create_vanilla_panel = false;
        self.new_instance_name.clear();
        self.refresh_instances();
        self.select_instance(&created.id);
        self.launch_vanilla_worker(created);
    }

    pub fn start_install_or_repair_selected(&mut self) {
        if self.install_state.is_running() {
            self.status_notice = Some(StatusNotice {
                is_error: true,
                message: "An install or repair operation is already in progress.".to_string(),
            });
            return;
        }
        let Some(selected) = self.selected_instance().cloned() else {
            self.status_notice = Some(StatusNotice {
                is_error: true,
                message: "Select an instance first.".to_string(),
            });
            return;
        };

        if selected.loader != "vanilla" {
            self.status_notice = Some(StatusNotice {
                is_error: true,
                message: format!(
                    "Instance '{}' uses '{}'. Modloader install/repair is not migrated yet.",
                    selected.name, selected.loader
                ),
            });
            return;
        }

        if self.instance_origin(&selected.id) != InstanceOrigin::RustWorkspace {
            self.status_notice = Some(StatusNotice {
                is_error: true,
                message: "Only Rust-owned workspace instances can be repaired here; existing instances remain read-only.".to_string(),
            });
            return;
        }

        self.launch_vanilla_worker(selected);
    }

    fn launch_vanilla_worker(&mut self, instance: InstanceSummary) {
        let cancel = Arc::new(AtomicBool::new(false));
        let cancel_worker = Arc::clone(&cancel);
        let (tx, rx) = mpsc::channel();
        self.install_rx = Some(rx);

        let initial_progress = luminamc_core::InstallProgress {
            stage: luminamc_core::InstallStage::FetchingManifest,
            message: format!("Starting Vanilla {} verification...", instance.mc_version),
            completed: 0,
            total: 0,
            verified: 0,
            repaired: 0,
            failed: 0,
            bytes_downloaded: 0,
        };

        self.install_state = InstallTaskState::Running {
            instance_id: instance.id.clone(),
            instance_name: instance.name.clone(),
            mc_version: instance.mc_version.clone(),
            progress: initial_progress,
            cancel,
        };

        let options = VanillaInstallOptions {
            instance_dir: instance.instance_dir,
            mc_version: instance.mc_version,
            concurrency: 6,
        };

        std::thread::spawn(move || {
            let transport = UreqTransport::new();
            let result = install_or_repair_vanilla(&options, &transport, &cancel_worker, &|p| {
                let _ = tx.send(InstallWorkerEvent::Progress(p));
            })
            .map_err(|err| (err.kind, err.message));
            let _ = tx.send(InstallWorkerEvent::Finished(result));
        });
    }

    pub fn cancel_active_install(&mut self) {
        if let InstallTaskState::Running { cancel, .. } = &self.install_state {
            cancel.store(true, Ordering::Relaxed);
            self.status_notice = Some(StatusNotice {
                is_error: false,
                message: "Canceling Vanilla download and cleaning up partial files...".to_string(),
            });
        }
    }

    pub fn has_background_work(&self) -> bool {
        self.catalog_status == CatalogStatus::Loading || self.install_state.is_running()
    }

    pub fn poll_background_tasks(&mut self) {
        if let Some(rx) = self.catalog_rx.take() {
            match rx.try_recv() {
                Ok(Ok(versions)) => {
                    if let Some(latest) = versions.iter().find(|v| v.version_type == "release")
                        && (self.selected_catalog_version.is_empty()
                            || !versions
                                .iter()
                                .any(|v| v.id == self.selected_catalog_version))
                    {
                        self.selected_catalog_version = latest.id.clone();
                    }
                    self.catalog_versions = versions;
                    self.catalog_status = CatalogStatus::Loaded;
                }
                Ok(Err(err)) => {
                    self.catalog_status = CatalogStatus::Failed(err);
                }
                Err(TryRecvError::Empty) => {
                    self.catalog_rx = Some(rx);
                }
                Err(TryRecvError::Disconnected) => {
                    self.catalog_status = CatalogStatus::Failed(
                        "Version catalog worker stopped unexpectedly.".into(),
                    );
                }
            }
        }

        if let Some(rx) = self.install_rx.take() {
            let mut keep_rx = true;
            loop {
                match rx.try_recv() {
                    Ok(InstallWorkerEvent::Progress(next)) => {
                        if let InstallTaskState::Running { progress, .. } = &mut self.install_state
                        {
                            *progress = next;
                        }
                    }
                    Ok(InstallWorkerEvent::Finished(result)) => {
                        keep_rx = false;
                        let target_id = match &self.install_state {
                            InstallTaskState::Running { instance_id, .. } => instance_id.clone(),
                            _ => String::new(),
                        };
                        match result {
                            Ok(report) => {
                                self.install_state = InstallTaskState::Succeeded {
                                    instance_id: target_id,
                                    report: report.clone(),
                                };
                                self.status_notice = Some(StatusNotice {
                                    is_error: false,
                                    message: format!(
                                        "Vanilla {} verified/repaired ({} verified, {} repaired, {} native DLLs).",
                                        report.mc_version,
                                        report.verified,
                                        report.repaired,
                                        report.natives_extracted
                                    ),
                                });
                                self.refresh_instances();
                            }
                            Err((VanillaErrorKind::Canceled, msg)) => {
                                self.install_state = InstallTaskState::Canceled {
                                    instance_id: target_id,
                                    message: msg.clone(),
                                };
                                self.status_notice = Some(StatusNotice {
                                    is_error: false,
                                    message: msg,
                                });
                            }
                            Err((_kind, msg)) => {
                                self.install_state = InstallTaskState::Failed {
                                    instance_id: target_id,
                                    error: msg.clone(),
                                };
                                self.status_notice = Some(StatusNotice {
                                    is_error: true,
                                    message: msg,
                                });
                            }
                        }
                        break;
                    }
                    Err(TryRecvError::Empty) => break,
                    Err(TryRecvError::Disconnected) => {
                        keep_rx = false;
                        self.install_state = InstallTaskState::Failed {
                            instance_id: String::new(),
                            error: "Vanilla install worker terminated unexpectedly.".to_string(),
                        };
                        break;
                    }
                }
            }
            if keep_rx {
                self.install_rx = Some(rx);
            }
        }
    }

    fn persist_settings_quietly(&mut self) {
        match save_rust_settings(&self.settings_path, &self.settings) {
            Ok(clean) => {
                self.settings = clean;
                self.settings_existed_on_disk = true;
            }
            Err(err) => {
                self.status_notice = Some(StatusNotice {
                    is_error: true,
                    message: err,
                });
            }
        }
    }

    fn persist_settings_with_notice(&mut self, ok_message: &str) {
        match save_rust_settings(&self.settings_path, &self.settings) {
            Ok(clean) => {
                self.settings = clean;
                self.settings_existed_on_disk = true;
                self.status_notice = Some(StatusNotice {
                    is_error: false,
                    message: ok_message.to_string(),
                });
            }
            Err(err) => {
                self.status_notice = Some(StatusNotice {
                    is_error: true,
                    message: err,
                });
            }
        }
    }
}

fn resolve_custom_dir(settings: &RustLauncherSettings) -> Option<PathBuf> {
    settings
        .custom_instances_dir
        .as_deref()
        .and_then(|raw| validate_custom_instances_dir(raw).ok())
}

fn scan_all_instances_readonly(
    settings: &RustLauncherSettings,
    rust_instances_dir: &Path,
    legacy_instances_dir: &Path,
) -> (InstanceScanResult, HashMap<String, InstanceOrigin>) {
    if let Some(custom_dir) = resolve_custom_dir(settings) {
        let scan = scan_instances_readonly(&custom_dir);
        let origins = scan
            .instances
            .iter()
            .map(|inst| (inst.id.clone(), InstanceOrigin::CustomDirectory))
            .collect();
        return (scan, origins);
    }

    let rust_scan = scan_instances_readonly(rust_instances_dir);
    let legacy_scan = scan_instances_readonly(legacy_instances_dir);

    let mut origins = HashMap::new();
    let mut combined = Vec::new();

    for inst in rust_scan.instances {
        origins.insert(inst.id.clone(), InstanceOrigin::RustWorkspace);
        combined.push(inst);
    }
    for inst in legacy_scan.instances {
        if !origins.contains_key(&inst.id) {
            origins.insert(inst.id.clone(), InstanceOrigin::LegacyLuminaData);
            combined.push(inst);
        }
    }

    combined.sort_by(|a, b| {
        b.last_played
            .cmp(&a.last_played)
            .then_with(|| b.created_at.cmp(&a.created_at))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    let scan = InstanceScanResult {
        root_path: rust_instances_dir.to_path_buf(),
        root_exists: rust_scan.root_exists || legacy_scan.root_exists,
        instances: combined,
        skipped_entries: rust_scan.skipped_entries + legacy_scan.skipped_entries,
        diagnostic: if !rust_scan.root_exists && !legacy_scan.root_exists {
            legacy_scan.diagnostic.or(rust_scan.diagnostic)
        } else {
            None
        },
    };
    (scan, origins)
}

fn pick_initial_instance(
    settings: &RustLauncherSettings,
    instances: &[InstanceSummary],
) -> Option<String> {
    if let Some(last_id) = settings.last_selected_instance_id.as_deref()
        && instances.iter().any(|inst| inst.id == last_id)
    {
        return Some(last_id.to_string());
    }
    instances.first().map(|inst| inst.id.clone())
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
                "luminamc-ui-state-{prefix}-{}-{unique}",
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

    fn seed_fixture_instances(root: &Path) {
        let fabric_dir = root.join("fabric-1-21-1");
        std::fs::create_dir_all(&fabric_dir).unwrap();
        std::fs::write(
            fabric_dir.join("instance.json"),
            r#"{
              "id": "fabric-1-21-1",
              "name": "Sodium & Iris",
              "mcVersion": "1.21.1",
              "loader": "fabric",
              "loaderVersion": "0.16.10",
              "maxRamMb": 6144,
              "installed": true,
              "installedSignature": "1.21.1:fabric:0.16.10"
            }"#,
        )
        .unwrap();

        let vanilla_dir = root.join("vanilla-1-21-4");
        std::fs::create_dir_all(&vanilla_dir).unwrap();
        std::fs::write(
            vanilla_dir.join("instance.json"),
            r#"{
              "id": "vanilla-1-21-4",
              "name": "Vanilla Pure",
              "mcVersion": "1.21.4",
              "loader": "vanilla",
              "maxRamMb": 4096
            }"#,
        )
        .unwrap();
    }

    #[test]
    fn home_fits_stacked_and_side_by_side_layouts() {
        use eframe::egui;
        let temp = TempDirGuard::new("home-layout");
        let instances = temp.0.join("instances");
        seed_fixture_instances(&instances);
        let mut state =
            LauncherAppState::load_from_paths(temp.0.join("LuminaRust/settings.json"), instances);
        let tokens = crate::theme::ThemeTokens::from_settings(&state.settings);
        let ctx = egui::Context::default();
        crate::theme::apply_egui_theme(&ctx, &tokens);
        for width in [540., 740., 884., 1200.] {
            let input = egui::RawInput {
                screen_rect: Some(egui::Rect::from_min_size(
                    egui::Pos2::ZERO,
                    egui::vec2(width, 900.),
                )),
                ..Default::default()
            };
            let mut output = ctx.run_ui(input, |ui| {
                let available = ui.available_width();
                crate::views::home::render(ui, &mut state, &tokens);
                assert!(
                    ui.min_rect().width() <= available + 1.,
                    "overflow at {width}: {:?}",
                    ui.min_rect()
                );
                if width >= 884. {
                    assert!(ui.min_rect().height() < 660.);
                }
            });
            output.textures_delta.clear();
        }
    }

    #[test]
    fn loads_instances_and_persists_appearance_without_touching_legacy_config() {
        let temp = TempDirGuard::new("appearance");
        let legacy_data = temp.0.join("LuminaData");
        let legacy_instances = legacy_data.join("instances");
        let legacy_config = legacy_data.join("config.json");
        std::fs::create_dir_all(&legacy_instances).unwrap();
        std::fs::write(
            &legacy_config,
            b"{\"accounts\":[{\"accessToken\":\"secret\"}]}",
        )
        .unwrap();
        seed_fixture_instances(&legacy_instances);

        let rust_settings = temp.0.join("LuminaRust").join("settings.json");

        let mut state =
            LauncherAppState::load_from_paths(rust_settings.clone(), legacy_instances.clone());
        assert_eq!(state.instance_scan.instances.len(), 2);
        assert_eq!(state.settings.interface_style, InterfaceStyle::Classic);
        assert_eq!(
            state.instance_origin("vanilla-1-21-4"),
            InstanceOrigin::LegacyLuminaData
        );

        state.set_interface_style(InterfaceStyle::Modrinth);
        state.set_theme_accent(ThemeAccent::Emerald);
        state.select_instance("vanilla-1-21-4");

        let reloaded = LauncherAppState::load_from_paths(rust_settings, legacy_instances);
        assert_eq!(reloaded.settings.interface_style, InterfaceStyle::Modrinth);
        assert_eq!(reloaded.settings.theme_accent, ThemeAccent::Emerald);
        assert_eq!(
            reloaded.selected_instance_id.as_deref(),
            Some("vanilla-1-21-4")
        );

        assert_eq!(
            std::fs::read_to_string(&legacy_config).unwrap(),
            "{\"accounts\":[{\"accessToken\":\"secret\"}]}"
        );
    }

    #[test]
    fn filters_instances_by_name_version_and_loader() {
        let temp = TempDirGuard::new("filter");
        let instances_dir = temp.0.join("instances");
        std::fs::create_dir_all(&instances_dir).unwrap();
        seed_fixture_instances(&instances_dir);

        let rust_settings = temp.0.join("LuminaRust").join("settings.json");
        let mut state = LauncherAppState::load_from_paths(rust_settings, instances_dir);
        assert_eq!(state.filtered_instances().len(), 2);

        state.instance_search = "fabric".to_string();
        assert_eq!(state.filtered_instances().len(), 1);
        assert_eq!(state.filtered_instances()[0].id, "fabric-1-21-1");

        state.instance_search = "1.21.4".to_string();
        assert_eq!(state.filtered_instances().len(), 1);
        assert_eq!(state.filtered_instances()[0].id, "vanilla-1-21-4");
    }

    #[test]
    fn rejects_invalid_custom_instances_dir_without_overwriting_saved_settings() {
        let temp = TempDirGuard::new("invalid-dir");
        let instances_dir = temp.0.join("instances");
        std::fs::create_dir_all(&instances_dir).unwrap();
        let rust_settings = temp.0.join("LuminaRust").join("settings.json");

        let mut state = LauncherAppState::load_from_paths(rust_settings, instances_dir);
        state.custom_dir_draft = "relative/../bad".to_string();
        state.apply_general_preferences();

        assert!(state.status_notice.as_ref().is_some_and(|n| n.is_error));
        assert_eq!(state.settings.custom_instances_dir, None);
    }

    #[test]
    fn clamps_memory_preferences_and_resets_rust_settings_safely() {
        let temp = TempDirGuard::new("reset-ram");
        let instances_dir = temp.0.join("instances");
        std::fs::create_dir_all(&instances_dir).unwrap();
        let rust_settings = temp.0.join("LuminaRust").join("settings.json");

        let mut state = LauncherAppState::load_from_paths(rust_settings, instances_dir);
        state.min_ram_draft = 8192;
        state.max_ram_draft = 2048;
        state.apply_general_preferences();

        assert_eq!(state.settings.min_ram_mb, 8192);
        assert_eq!(state.settings.max_ram_mb, 8192);

        state.set_interface_style(InterfaceStyle::Refined);
        state.reset_rust_settings();
        assert_eq!(state.settings.interface_style, InterfaceStyle::Classic);
        assert_eq!(state.settings.min_ram_mb, 2048);
        assert_eq!(state.settings.max_ram_mb, 4096);
    }

    #[test]
    fn blocks_modloader_repair_and_protects_legacy_instances_by_default() {
        let temp = TempDirGuard::new("legacy-guard");
        let legacy_instances = temp.0.join("LuminaData").join("instances");
        std::fs::create_dir_all(&legacy_instances).unwrap();
        seed_fixture_instances(&legacy_instances);

        let rust_settings = temp.0.join("LuminaRust").join("settings.json");
        let mut state = LauncherAppState::load_from_paths(rust_settings, legacy_instances);

        // Modloader instance rejected
        state.select_instance("fabric-1-21-1");
        state.start_install_or_repair_selected();
        assert!(state.status_notice.as_ref().is_some_and(|n| n.is_error));
        assert!(!state.install_state.is_running());

        // Legacy Vanilla instance protected until explicit opt-in
        state.select_instance("vanilla-1-21-4");
        state.start_install_or_repair_selected();
        assert!(state.status_notice.as_ref().is_some_and(|n| n.is_error));
        assert!(!state.install_state.is_running());
    }
}
