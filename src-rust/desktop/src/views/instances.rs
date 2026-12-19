use eframe::egui::{self, Color32, CornerRadius, Frame, Margin, Stroke};

use crate::state::{CatalogStatus, InstallTaskState, LauncherAppState};
use crate::theme::{ThemeTokens, card_frame, disabled_unmigrated_button, parse_hex_color, pill};

pub fn render(ui: &mut egui::Ui, state: &mut LauncherAppState, tokens: &ThemeTokens) {
    ui.horizontal_wrapped(|ui| {
        ui.vertical(|ui| {
            ui.label(
                egui::RichText::new("Instances")
                    .size(24.0)
                    .strong()
                    .color(tokens.text_primary),
            );
            ui.label(
                egui::RichText::new(
                    "Safe read-only inspection of existing instance metadata, folders, and content counts.",
                )
                .size(12.5)
                .color(tokens.text_secondary),
            );
        });

        ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
            if ui.add_enabled(!state.install_state.is_running(), egui::Button::new("Create Vanilla instance")).clicked() {
                state.show_create_vanilla_panel = !state.show_create_vanilla_panel;
                if state.show_create_vanilla_panel && state.catalog_versions.is_empty() {
                    state.start_fetch_version_catalog();
                }
            }
            disabled_unmigrated_button(
                ui,
                tokens,
                "Import .mrpack",
                "Modpack archive importing is not migrated to Rust yet.",
            );
            disabled_unmigrated_button(
                ui,
                tokens,
                "Restore Backup",
                "Instance backup restoration is not migrated to Rust yet.",
            );
        });
    });

    ui.add_space(tokens.panel_gap);

    if state.show_create_vanilla_panel {
        card_frame(tokens).show(ui, |ui| {
            ui.heading("Create a Rust-owned Vanilla instance");
            ui.label("Files are stored in the separate LuminaRust workspace. Minecraft launching is not yet available.");
            ui.horizontal(|ui| {
                ui.label("Name:");
                ui.text_edit_singleline(&mut state.new_instance_name);
            });
            ui.checkbox(&mut state.catalog_releases_only, "Stable releases only");
            match &state.catalog_status {
                CatalogStatus::Loading => { ui.spinner(); ui.label("Loading Minecraft versions…"); }
                CatalogStatus::Failed(message) => { ui.colored_label(tokens.warning, message); }
                _ => {}
            }
            let versions: Vec<String> = state.filtered_catalog_versions().iter().map(|version| version.id.clone()).collect();
            egui::ComboBox::from_label("Version").selected_text(&state.selected_catalog_version).show_ui(ui, |ui| {
                for version in versions { ui.selectable_value(&mut state.selected_catalog_version, version.clone(), version); }
            });
            ui.horizontal(|ui| {
                if ui.add_enabled(!matches!(state.catalog_status, CatalogStatus::Loading), egui::Button::new("Refresh versions")).clicked() { state.start_fetch_version_catalog(); }
                if ui.add_enabled(!state.new_instance_name.trim().is_empty() && !state.install_state.is_running(), egui::Button::new("Create and download")).clicked() { state.start_create_and_install_vanilla(); }
                if ui.button("Cancel").clicked() { state.show_create_vanilla_panel = false; }
            });
        });
        ui.add_space(tokens.panel_gap);
    }
    download_status(ui, state, tokens);

    // Search & refresh toolbar
    card_frame(tokens).show(ui, |ui| {
        ui.horizontal_wrapped(|ui| {
            ui.label(
                egui::RichText::new("Filter:")
                    .size(13.0)
                    .color(tokens.text_secondary),
            );
            ui.add(
                egui::TextEdit::singleline(&mut state.instance_search)
                    .hint_text("Search by name, ID, Minecraft version, or loader...")
                    .desired_width(320.0),
            );
            if !state.instance_search.is_empty() && ui.button("Clear").clicked() {
                state.instance_search.clear();
            }
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                if ui.button("Refresh Read-Only Scan").clicked() {
                    state.refresh_instances_with_notice();
                }
                ui.label(
                    egui::RichText::new(format!(
                        "Root: {}",
                        state.active_instances_root().display()
                    ))
                    .size(11.5)
                    .color(tokens.text_muted),
                );
            });
        });

        if state.instance_scan.skipped_entries > 0 || state.instance_scan.diagnostic.is_some() {
            ui.add_space(6.0);
            ui.horizontal_wrapped(|ui| {
                if let Some(diag) = &state.instance_scan.diagnostic {
                    ui.label(egui::RichText::new(diag).size(12.0).color(tokens.warning));
                }
                if state.instance_scan.skipped_entries > 0 {
                    ui.label(
                        egui::RichText::new(format!(
                            "Skipped {} non-instance, symlink, or invalid folder(s) for safety.",
                            state.instance_scan.skipped_entries
                        ))
                        .size(12.0)
                        .color(tokens.text_muted),
                    );
                }
            });
        }
    });

    ui.add_space(tokens.panel_gap);

    let filtered: Vec<_> = state.filtered_instances().into_iter().cloned().collect();
    if filtered.is_empty() {
        card_frame(tokens).show(ui, |ui| {
            ui.label(
                egui::RichText::new("No matching instances found")
                    .size(16.0)
                    .strong(),
            );
            ui.add_space(4.0);
            ui.label(
                egui::RichText::new(
                    "Adjust your search query or verify the read-only instances directory in Settings.",
                )
                .size(12.5)
                .color(tokens.text_secondary),
            );
        });
        return;
    }

    if let Some(origin) = state.selected_instance_origin() {
        ui.label(format!("Selected instance source: {}", origin.badge()));
    }
    let selected_id = state.selected_instance_id.clone();

    ui.columns(2, |columns| {
        // Left: Instance list
        columns[0].vertical(|ui| {
            for inst in &filtered {
                let is_selected = selected_id.as_deref() == Some(inst.id.as_str());
                let inst_accent = parse_hex_color(&inst.accent_color, tokens.accent_primary);
                let frame = Frame::new()
                    .fill(if is_selected {
                        tokens.card_elevated
                    } else {
                        tokens.card_fill
                    })
                    .stroke(Stroke::new(
                        if is_selected { 1.5 } else { 1.0 },
                        if is_selected {
                            inst_accent
                        } else {
                            tokens.border_subtle
                        },
                    ))
                    .corner_radius(CornerRadius::same(tokens.card_radius))
                    .inner_margin(Margin::same(14));

                frame.show(ui, |ui| {
                    ui.horizontal(|ui| {
                        ui.vertical(|ui| {
                            ui.label(
                                egui::RichText::new(&inst.name)
                                    .size(15.0)
                                    .strong()
                                    .color(tokens.text_primary),
                            );
                            ui.label(
                                egui::RichText::new(format!(
                                    "{} · Minecraft {} · {}",
                                    inst.id, inst.mc_version, inst.loader
                                ))
                                .size(12.0)
                                .color(tokens.text_secondary),
                            );
                        });
                        ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                            if ui
                                .button(if is_selected { "Inspecting" } else { "Inspect" })
                                .clicked()
                            {
                                state.select_instance(&inst.id);
                            }
                        });
                    });

                    ui.add_space(6.0);
                    ui.horizontal_wrapped(|ui| {
                        pill(
                            ui,
                            if inst.is_installed {
                                "Installed"
                            } else {
                                "Not installed"
                            },
                            if inst.is_installed {
                                tokens.success.gamma_multiply(0.16)
                            } else {
                                tokens.warning.gamma_multiply(0.16)
                            },
                            if inst.is_installed {
                                tokens.success.gamma_multiply(0.45)
                            } else {
                                tokens.warning.gamma_multiply(0.45)
                            },
                            if inst.is_installed {
                                tokens.success
                            } else {
                                tokens.warning
                            },
                            12,
                        );
                        pill(
                            ui,
                            &format!("{} mods", inst.counts.mods),
                            tokens.card_elevated,
                            tokens.border_subtle,
                            tokens.text_secondary,
                            12,
                        );
                        pill(
                            ui,
                            &format!("{} worlds", inst.counts.worlds),
                            tokens.card_elevated,
                            tokens.border_subtle,
                            tokens.text_secondary,
                            12,
                        );
                    });
                });
                ui.add_space(8.0);
            }
        });

        // Right: Selected instance read-only inspector
        columns[1].vertical(|ui| {
            let Some(inst) = state
                .selected_instance()
                .filter(|selected| filtered.iter().any(|item| item.id == selected.id))
                .or_else(|| filtered.first())
                .cloned()
            else {
                return;
            };

            let inst_accent = parse_hex_color(&inst.accent_color, tokens.accent_primary);
            Frame::new()
                .fill(tokens.card_fill)
                .stroke(Stroke::new(1.2, inst_accent.gamma_multiply(0.55)))
                .corner_radius(CornerRadius::same(tokens.card_radius))
                .inner_margin(Margin::same(tokens.card_padding))
                .show(ui, |ui| {
                    ui.label(
                        egui::RichText::new("READ-ONLY INSTANCE INSPECTOR")
                            .size(10.5)
                            .strong()
                            .color(tokens.accent_secondary),
                    );
                    ui.add_space(4.0);
                    ui.label(
                        egui::RichText::new(&inst.name)
                            .size(20.0)
                            .strong()
                            .color(tokens.text_primary),
                    );
                    if !inst.description.is_empty() {
                        ui.add_space(4.0);
                        ui.label(
                            egui::RichText::new(&inst.description)
                                .size(12.5)
                                .color(tokens.text_secondary),
                        );
                    }

                    ui.add_space(12.0);
                    egui::Grid::new("instance_metadata_grid")
                        .num_columns(2)
                        .spacing([16.0, 6.0])
                        .show(ui, |ui| {
                            meta_row(ui, tokens, "Instance ID", &inst.id);
                            meta_row(ui, tokens, "Minecraft Version", &inst.mc_version);
                            let loader_label = if inst.loader_version.is_empty() {
                                inst.loader.clone()
                            } else {
                                format!("{} ({})", inst.loader, inst.loader_version)
                            };
                            meta_row(ui, tokens, "Modloader", &loader_label);
                            meta_row(
                                ui,
                                tokens,
                                "Memory Range",
                                &format!("{} MB – {} MB", inst.min_ram_mb, inst.max_ram_mb),
                            );
                            meta_row(
                                ui,
                                tokens,
                                "Playtime",
                                &format!("{} minutes", inst.playtime_minutes),
                            );
                            meta_row(
                                ui,
                                tokens,
                                "Last Played",
                                inst.last_played.as_deref().unwrap_or("Never"),
                            );
                            meta_row(
                                ui,
                                tokens,
                                "Disk Readiness",
                                if inst.is_installed {
                                    "Installed metadata present (read-only)"
                                } else {
                                    "Not installed / requires download"
                                },
                            );
                            meta_row(
                                ui,
                                tokens,
                                "Instance Folder",
                                &inst.instance_dir.to_string_lossy(),
                            );
                        });

                    ui.add_space(12.0);
                    ui.label(
                        egui::RichText::new("Content Folders (Read-Only Counts)")
                            .size(13.0)
                            .strong()
                            .color(tokens.text_primary),
                    );
                    ui.add_space(6.0);
                    ui.horizontal_wrapped(|ui| {
                        for (label, count) in [
                            ("Mods", inst.counts.mods),
                            ("Shaders", inst.counts.shaders),
                            ("Resource Packs", inst.counts.resourcepacks),
                            ("Datapacks", inst.counts.datapacks),
                            ("Worlds", inst.counts.worlds),
                            ("Screenshots", inst.counts.screenshots),
                        ] {
                            pill(
                                ui,
                                &format!("{label}: {count}"),
                                tokens.card_elevated,
                                tokens.border_subtle,
                                Color32::WHITE,
                                tokens.control_radius,
                            );
                        }
                    });

                    ui.add_space(14.0);
                    ui.separator();
                    ui.add_space(10.0);

                    ui.label(
                        egui::RichText::new(
                            "Instance Lifecycle Actions (Disabled in Read-Only Slice)",
                        )
                        .size(12.5)
                        .strong()
                        .color(tokens.text_secondary),
                    );
                    ui.add_space(6.0);
                    ui.horizontal_wrapped(|ui| {
                        disabled_unmigrated_button(
                            ui,
                            tokens,
                            "Launch",
                            "Launching Minecraft is not migrated to Rust yet.",
                        );
                        let rust_owned = state.instance_origin(&inst.id)
                            == crate::state::InstanceOrigin::RustWorkspace;
                        if ui
                            .add_enabled(
                                rust_owned
                                    && inst.loader == "vanilla"
                                    && !state.install_state.is_running(),
                                egui::Button::new("Install / Repair Vanilla"),
                            )
                            .on_hover_text("Only Rust-owned Vanilla instances can be changed.")
                            .clicked()
                        {
                            state.select_instance(&inst.id);
                            state.start_install_or_repair_selected();
                        }
                        disabled_unmigrated_button(
                            ui,
                            tokens,
                            "Backup",
                            "Instance backup export is not migrated to Rust yet.",
                        );
                        disabled_unmigrated_button(
                            ui,
                            tokens,
                            "Delete",
                            "Instance deletion is intentionally disabled in the read-only slice.",
                        );
                    });
                });
        });
    });
}

fn meta_row(ui: &mut egui::Ui, tokens: &ThemeTokens, label: &str, value: &str) {
    ui.label(
        egui::RichText::new(label)
            .size(12.0)
            .color(tokens.text_muted),
    );
    ui.label(
        egui::RichText::new(value)
            .size(12.5)
            .color(tokens.text_primary),
    );
    ui.end_row();
}

pub(super) fn download_status(
    ui: &mut egui::Ui,
    state: &mut LauncherAppState,
    tokens: &ThemeTokens,
) {
    let progress = match &state.install_state {
        InstallTaskState::Running {
            instance_name,
            mc_version,
            progress,
            ..
        } => Some(format!(
            "{} · {} — {} ({}/{})",
            instance_name, mc_version, progress.message, progress.completed, progress.total
        )),
        InstallTaskState::Succeeded {
            instance_id,
            report,
        } => Some(format!(
            "{}: {} verified, {} repaired",
            instance_id, report.verified, report.repaired
        )),
        InstallTaskState::Canceled {
            instance_id,
            message,
        } => Some(format!("{instance_id}: {message}")),
        InstallTaskState::Failed { instance_id, error } => Some(format!("{instance_id}: {error}")),
        InstallTaskState::Idle => None,
    };
    if let Some(message) = progress {
        card_frame(tokens).show(ui, |ui| {
            ui.label(message);
            if let InstallTaskState::Running { progress, .. } = &state.install_state
                && progress.total > 0
            {
                let fraction = progress.completed as f32 / progress.total as f32;
                ui.add(egui::ProgressBar::new(fraction.clamp(0., 1.)).show_percentage());
            }
            if state.install_state.is_running() && ui.button("Cancel download").clicked() {
                state.cancel_active_install();
            }
        });
        ui.add_space(tokens.panel_gap);
    }
}
