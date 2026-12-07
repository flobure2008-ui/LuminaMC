use eframe::egui::{self, Color32, CornerRadius, Frame, Margin, Stroke};

use crate::state::{LauncherAppState, NavScreen};
use crate::theme::{
    ThemeTokens, card_frame, disabled_unmigrated_button, hero_frame, parse_hex_color, pill,
};

pub fn render(ui: &mut egui::Ui, state: &mut LauncherAppState, tokens: &ThemeTokens) {
    ui.add_space(2.0);

    // Read-only safety banner
    Frame::new()
        .fill(tokens.accent_primary.gamma_multiply(0.12))
        .stroke(Stroke::new(1.0, tokens.accent_primary.gamma_multiply(0.35)))
        .corner_radius(CornerRadius::same(tokens.control_radius))
        .inner_margin(Margin::symmetric(14, 10))
        .show(ui, |ui| {
            ui.horizontal_wrapped(|ui| {
                ui.label(
                    egui::RichText::new("READ-ONLY EXPERIMENTAL BUILD")
                        .size(11.0)
                        .strong()
                        .color(tokens.accent_secondary),
                );
                ui.label(
                    egui::RichText::new(
                        "Instance metadata is read safely without modifying worlds, mods, accounts, or legacy settings.",
                    )
                    .size(12.5)
                    .color(tokens.text_secondary),
                );
            });
        });

    ui.add_space(tokens.panel_gap);

    // Hero card for active instance
    if let Some(active) = state.selected_instance().cloned() {
        let inst_accent = parse_hex_color(&active.accent_color, tokens.accent_primary);
        hero_frame(tokens, inst_accent).show(ui, |ui| {
            ui.horizontal_wrapped(|ui| {
                pill(
                    ui,
                    &format!("MINECRAFT {}", active.mc_version),
                    inst_accent.gamma_multiply(0.24),
                    inst_accent.gamma_multiply(0.55),
                    Color32::WHITE,
                    20,
                );
                let loader_text = if active.loader_version.is_empty() {
                    active.loader.to_ascii_uppercase()
                } else {
                    format!(
                        "{} {}",
                        active.loader.to_ascii_uppercase(),
                        active.loader_version
                    )
                };
                pill(
                    ui,
                    &loader_text,
                    tokens.card_elevated,
                    tokens.border_subtle,
                    tokens.text_primary,
                    20,
                );
                if active.is_installed {
                    pill(
                        ui,
                        "Installed (read-only)",
                        tokens.success.gamma_multiply(0.18),
                        tokens.success.gamma_multiply(0.45),
                        tokens.success,
                        20,
                    );
                } else {
                    pill(
                        ui,
                        "Download / Install needed",
                        tokens.warning.gamma_multiply(0.18),
                        tokens.warning.gamma_multiply(0.45),
                        tokens.warning,
                        20,
                    );
                }
                pill(
                    ui,
                    &format!("{:.1} GB RAM", active.max_ram_mb as f32 / 1024.0),
                    tokens.card_elevated,
                    tokens.border_subtle,
                    tokens.text_secondary,
                    20,
                );
                pill(
                    ui,
                    &format!("{} min played", active.playtime_minutes),
                    tokens.card_elevated,
                    tokens.border_subtle,
                    tokens.text_secondary,
                    20,
                );
            });

            ui.add_space(12.0);
            ui.label(
                egui::RichText::new(&active.name)
                    .size(26.0)
                    .strong()
                    .color(tokens.text_primary),
            );
            if !active.description.is_empty() {
                ui.add_space(4.0);
                ui.label(
                    egui::RichText::new(&active.description)
                        .size(13.5)
                        .color(tokens.text_secondary),
                );
            }

            ui.add_space(14.0);
            ui.horizontal_wrapped(|ui| {
                for (label, count) in [
                    ("Mods", active.counts.mods),
                    ("Shaders", active.counts.shaders),
                    ("Resource Packs", active.counts.resourcepacks),
                    ("Datapacks", active.counts.datapacks),
                    ("Worlds", active.counts.worlds),
                    ("Screenshots", active.counts.screenshots),
                ] {
                    pill(
                        ui,
                        &format!("{count} {label}"),
                        tokens.card_fill,
                        tokens.border_subtle,
                        tokens.text_secondary,
                        tokens.control_radius,
                    );
                }
            });

            ui.add_space(16.0);
            ui.separator();
            ui.add_space(10.0);

            ui.horizontal_wrapped(|ui| {
                disabled_unmigrated_button(
                    ui,
                    tokens,
                    "Launch Game",
                    "Minecraft Java process launching and authentication are not migrated to Rust yet.",
                );
                disabled_unmigrated_button(
                    ui,
                    tokens,
                    "Download / Repair",
                    "Official Mojang/modloader downloading and file repair are not migrated to Rust yet.",
                );
                if ui.button("Inspect Metadata ->").clicked() {
                    state.active_screen = NavScreen::Instances;
                }
            });
        });
    } else {
        card_frame(tokens).show(ui, |ui| {
            ui.label(
                egui::RichText::new("No Minecraft instances discovered yet")
                    .size(18.0)
                    .strong(),
            );
            ui.add_space(6.0);
            ui.label(
                egui::RichText::new(format!(
                    "Checked read-only path: {}",
                    state.active_instances_root().display()
                ))
                .size(12.5)
                .color(tokens.text_secondary),
            );
            if let Some(diag) = &state.instance_scan.diagnostic {
                ui.add_space(4.0);
                ui.label(egui::RichText::new(diag).size(12.5).color(tokens.warning));
            }
            ui.add_space(10.0);
            ui.horizontal_wrapped(|ui| {
                if ui.button("Refresh Read-Only Scan").clicked() {
                    state.refresh_instances();
                }
                if ui.button("Configure Instances Path in Settings").clicked() {
                    state.active_screen = NavScreen::Settings;
                    state.settings_section = crate::state::SettingsSection::General;
                }
            });
        });
    }

    ui.add_space(tokens.panel_gap);

    // Quick Ecosystem Hub (Disabled — Not Migrated Yet)
    ui.horizontal(|ui| {
        ui.label(
            egui::RichText::new("Quick Catalog — Modrinth & CurseForge")
                .size(16.0)
                .strong(),
        );
        ui.label(
            egui::RichText::new("(Not migrated yet)")
                .size(12.0)
                .color(tokens.text_muted),
        );
    });
    ui.add_space(6.0);

    ui.columns(5, |columns| {
        let categories = [
            ("Mods", "Fabric, NeoForge, Forge, Quilt"),
            ("Shaders", "Iris, Complementary, BSL"),
            ("Resource Packs", "HD, PBR, Faithless"),
            ("Datapacks", "Terralith, Structures"),
            ("Modpacks", ".mrpack & CurseForge"),
        ];
        for (idx, (title, sub)) in categories.iter().enumerate() {
            Frame::new()
                .fill(tokens.card_fill.gamma_multiply(0.75))
                .stroke(Stroke::new(1.0, tokens.border_subtle))
                .corner_radius(CornerRadius::same(tokens.card_radius))
                .inner_margin(Margin::same(12))
                .show(&mut columns[idx], |ui| {
                    ui.set_min_height(74.0);
                    ui.label(
                        egui::RichText::new(*title)
                            .size(13.5)
                            .strong()
                            .color(tokens.text_secondary),
                    );
                    ui.label(
                        egui::RichText::new(*sub)
                            .size(11.0)
                            .color(tokens.text_muted),
                    );
                    ui.add_space(6.0);
                    ui.label(
                        egui::RichText::new("Disabled: not migrated yet")
                            .size(10.5)
                            .color(tokens.warning),
                    );
                });
        }
    });

    ui.add_space(tokens.panel_gap);

    // Discovered instances quick-pick list
    ui.horizontal(|ui| {
        ui.label(
            egui::RichText::new(format!(
                "Discovered Instances ({})",
                state.instance_scan.instances.len()
            ))
            .size(16.0)
            .strong(),
        );
        ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
            disabled_unmigrated_button(
                ui,
                tokens,
                "New Instance",
                "Instance creation is not migrated to Rust yet.",
            );
            if ui.button("Refresh").clicked() {
                state.refresh_instances();
            }
        });
    });
    ui.add_space(8.0);

    if !state.instance_scan.instances.is_empty() {
        let instances = state.instance_scan.instances.clone();
        let selected_id = state.selected_instance_id.clone();

        for chunk in instances.chunks(2) {
            ui.columns(2, |cols| {
                for (i, inst) in chunk.iter().enumerate() {
                    let is_selected = selected_id.as_deref() == Some(inst.id.as_str());
                    let inst_accent = parse_hex_color(&inst.accent_color, tokens.accent_primary);
                    let border = if is_selected {
                        Stroke::new(1.5, inst_accent)
                    } else {
                        Stroke::new(1.0, tokens.border_subtle)
                    };
                    Frame::new()
                        .fill(if is_selected {
                            tokens.card_elevated
                        } else {
                            tokens.card_fill
                        })
                        .stroke(border)
                        .corner_radius(CornerRadius::same(tokens.card_radius))
                        .inner_margin(Margin::same(tokens.card_padding))
                        .show(&mut cols[i], |ui| {
                            ui.horizontal(|ui| {
                                ui.label(
                                    egui::RichText::new(&inst.name)
                                        .size(15.0)
                                        .strong()
                                        .color(tokens.text_primary),
                                );
                                ui.with_layout(
                                    egui::Layout::right_to_left(egui::Align::Center),
                                    |ui| {
                                        if is_selected {
                                            pill(
                                                ui,
                                                "Selected",
                                                inst_accent.gamma_multiply(0.22),
                                                inst_accent.gamma_multiply(0.6),
                                                Color32::WHITE,
                                                12,
                                            );
                                        }
                                    },
                                );
                            });
                            ui.add_space(4.0);
                            ui.label(
                                egui::RichText::new(format!(
                                    "MC {} · {} · {} mods · {} worlds",
                                    inst.mc_version,
                                    inst.loader,
                                    inst.counts.mods,
                                    inst.counts.worlds
                                ))
                                .size(12.0)
                                .color(tokens.text_secondary),
                            );
                            ui.add_space(10.0);
                            ui.horizontal(|ui| {
                                if ui
                                    .button(if is_selected { "Selected" } else { "Select" })
                                    .clicked()
                                {
                                    state.select_instance(&inst.id);
                                }
                                if ui.button("Details").clicked() {
                                    state.select_instance(&inst.id);
                                    state.active_screen = NavScreen::Instances;
                                }
                            });
                        });
                }
            });
            ui.add_space(8.0);
        }
    }
}
