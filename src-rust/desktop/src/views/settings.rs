use eframe::egui::{self, Color32, CornerRadius, Frame, Margin, Rect, Sense, Stroke, Vec2};
use luminamc_core::{
    InterfaceStyle, MAX_GLASS_INTENSITY, MAX_RAM_MB, MIN_GLASS_INTENSITY, MIN_RAM_MB, ThemeAccent,
};

use crate::state::{LauncherAppState, SettingsSection};
use crate::theme::{ThemeTokens, accent_pair, card_frame, disabled_unmigrated_button, pill};

pub fn render(ui: &mut egui::Ui, state: &mut LauncherAppState, tokens: &ThemeTokens) {
    ui.label(
        egui::RichText::new("Appearance & Settings")
            .size(24.0)
            .strong()
            .color(tokens.text_primary),
    );
    ui.label(
        egui::RichText::new(
            "Saved to LuminaMC's Rust-owned settings file. Legacy Electron settings are never modified.",
        )
        .size(12.5)
        .color(tokens.text_secondary),
    );

    ui.add_space(12.0);

    // Sub-tabs
    ui.horizontal_wrapped(|ui| {
        for (section, label) in [
            (SettingsSection::Appearance, "Appearance"),
            (SettingsSection::General, "Paths & Memory"),
            (SettingsSection::Migration, "Java, Updates & Migration"),
        ] {
            let active = state.settings_section == section;
            let button = egui::Button::new(egui::RichText::new(label).size(13.0).strong().color(
                if active {
                    Color32::WHITE
                } else {
                    tokens.text_secondary
                },
            ))
            .fill(if active {
                tokens.accent_primary.gamma_multiply(0.32)
            } else {
                tokens.card_fill
            })
            .stroke(Stroke::new(
                1.0,
                if active {
                    tokens.accent_secondary
                } else {
                    tokens.border_subtle
                },
            ))
            .corner_radius(CornerRadius::same(tokens.control_radius));

            if ui.add(button).clicked() {
                state.settings_section = section;
            }
        }
    });

    ui.add_space(tokens.panel_gap);

    match state.settings_section {
        SettingsSection::Appearance => render_appearance(ui, state, tokens),
        SettingsSection::General => render_general(ui, state, tokens),
        SettingsSection::Migration => render_migration(ui, state, tokens),
    }
}

fn render_appearance(ui: &mut egui::Ui, state: &mut LauncherAppState, tokens: &ThemeTokens) {
    card_frame(tokens).show(ui, |ui| {
        ui.label(
            egui::RichText::new("Interface Style")
                .size(17.0)
                .strong()
                .color(tokens.text_primary),
        );
        ui.label(
            egui::RichText::new(
                "Switch between Classic, Refined, and Modrinth layouts. Changes persist immediately.",
            )
            .size(12.5)
            .color(tokens.text_secondary),
        );
        ui.add_space(12.0);

        ui.columns(3, |columns| {
            for (idx, style) in InterfaceStyle::ALL.iter().enumerate() {
                let selected = state.settings.interface_style == *style;
                let border = if selected {
                    Stroke::new(1.8, tokens.accent_secondary)
                } else {
                    Stroke::new(1.0, tokens.border_subtle)
                };
                let fill = if selected {
                    tokens.accent_primary.gamma_multiply(0.16)
                } else {
                    tokens.card_elevated.gamma_multiply(0.7)
                };

                let response = Frame::new()
                    .fill(fill)
                    .stroke(border)
                    .corner_radius(CornerRadius::same(tokens.card_radius))
                    .inner_margin(Margin::same(14))
                    .show(&mut columns[idx], |ui| {
                        ui.set_min_height(144.0);
                        draw_style_preview(ui, *style, tokens.accent_primary, tokens.accent_secondary);
                        ui.add_space(10.0);
                        ui.horizontal(|ui| {
                            ui.label(
                                egui::RichText::new(style.label())
                                    .size(14.5)
                                    .strong()
                                    .color(tokens.text_primary),
                            );
                            if selected {
                                ui.with_layout(
                                    egui::Layout::right_to_left(egui::Align::Center),
                                    |ui| {
                                        pill(
                                            ui,
                                            "Active",
                                            tokens.accent_primary.gamma_multiply(0.3),
                                            tokens.accent_secondary,
                                            Color32::WHITE,
                                            10,
                                        );
                                    },
                                );
                            }
                        });
                        ui.add_space(4.0);
                        ui.label(
                            egui::RichText::new(style.description())
                                .size(11.5)
                                .color(tokens.text_secondary),
                        );
                    })
                    .response
                    .interact(Sense::click());

                if response.clicked() {
                    state.set_interface_style(*style);
                }
            }
        });
    });

    ui.add_space(tokens.panel_gap);

    card_frame(tokens).show(ui, |ui| {
        ui.label(
            egui::RichText::new("Accent Palette & Surface Tuning")
                .size(17.0)
                .strong()
                .color(tokens.text_primary),
        );
        ui.add_space(10.0);

        ui.label(
            egui::RichText::new("Accent Color")
                .size(12.5)
                .strong()
                .color(tokens.text_secondary),
        );
        ui.add_space(6.0);

        ui.horizontal_wrapped(|ui| {
            for accent in ThemeAccent::ALL {
                let (primary, _) = accent_pair(accent);
                let active = state.settings.theme_accent == accent;
                let button =
                    egui::Button::new(egui::RichText::new(accent.label()).size(12.5).color(
                        if active {
                            Color32::WHITE
                        } else {
                            tokens.text_secondary
                        },
                    ))
                    .fill(if active {
                        primary.gamma_multiply(0.28)
                    } else {
                        tokens.card_elevated
                    })
                    .stroke(Stroke::new(
                        if active { 1.5 } else { 1.0 },
                        if active {
                            primary
                        } else {
                            tokens.border_subtle
                        },
                    ))
                    .corner_radius(CornerRadius::same(tokens.control_radius));

                if ui.add(button).clicked() {
                    state.set_theme_accent(accent);
                }
            }
        });

        ui.add_space(14.0);
        ui.horizontal(|ui| {
            ui.label(
                egui::RichText::new("Surface Depth / Glass Intensity")
                    .size(13.0)
                    .strong(),
            );
            ui.label(
                egui::RichText::new(format!("{} px", state.settings.glass_intensity))
                    .size(12.5)
                    .color(tokens.accent_secondary),
            );
        });
        let mut intensity = state.settings.glass_intensity;
        if ui
            .add(
                egui::Slider::new(&mut intensity, MIN_GLASS_INTENSITY..=MAX_GLASS_INTENSITY)
                    .show_value(false),
            )
            .changed()
        {
            state.set_glass_intensity(intensity);
        }

        ui.add_space(10.0);
        let mut animations = state.settings.animations_enabled;
        if ui
            .checkbox(
                &mut animations,
                "Enable subtle native transitions (saved to Rust settings)",
            )
            .changed()
        {
            state.set_animations_enabled(animations);
        }
    });
}

fn draw_style_preview(
    ui: &mut egui::Ui,
    style: InterfaceStyle,
    accent_primary: Color32,
    accent_secondary: Color32,
) {
    let desired_size = Vec2::new(ui.available_width().max(120.0), 56.0);
    let (rect, _) = ui.allocate_exact_size(desired_size, Sense::hover());
    let painter = ui.painter_at(rect);

    let (bg, sidebar_bg, card_bg, radius) = match style {
        InterfaceStyle::Classic => (
            Color32::from_rgb(12, 17, 34),
            Color32::from_rgb(20, 29, 54),
            Color32::from_rgb(31, 43, 76),
            8.0,
        ),
        InterfaceStyle::Refined => (
            Color32::from_rgb(15, 21, 34),
            Color32::from_rgb(21, 29, 46),
            Color32::from_rgb(29, 40, 61),
            6.0,
        ),
        InterfaceStyle::Modrinth => (
            Color32::from_rgb(17, 21, 29),
            Color32::from_rgb(24, 29, 39),
            Color32::from_rgb(36, 43, 56),
            4.0,
        ),
    };

    painter.rect_filled(rect, CornerRadius::same(radius as u8), bg);
    let sidebar_rect = Rect::from_min_max(
        rect.min + Vec2::new(5.0, 5.0),
        egui::pos2(rect.min.x + rect.width() * 0.24, rect.max.y - 5.0),
    );
    painter.rect_filled(sidebar_rect, CornerRadius::same(4), sidebar_bg);

    let content_x = sidebar_rect.max.x + 6.0;
    let hero_rect = Rect::from_min_max(
        egui::pos2(content_x, rect.min.y + 6.0),
        egui::pos2(rect.max.x - 6.0, rect.min.y + 24.0),
    );
    painter.rect_filled(
        hero_rect,
        CornerRadius::same(4),
        if style == InterfaceStyle::Classic {
            accent_primary.gamma_multiply(0.42)
        } else {
            card_bg
        },
    );

    let card_w = (rect.max.x - 6.0 - content_x - 6.0) / 2.0;
    let c1 = Rect::from_min_max(
        egui::pos2(content_x, rect.min.y + 29.0),
        egui::pos2(content_x + card_w, rect.max.y - 6.0),
    );
    let c2 = Rect::from_min_max(
        egui::pos2(content_x + card_w + 6.0, rect.min.y + 29.0),
        egui::pos2(rect.max.x - 6.0, rect.max.y - 6.0),
    );
    painter.rect_filled(c1, CornerRadius::same(4), card_bg);
    painter.rect_filled(c2, CornerRadius::same(4), card_bg);

    let dot_pos = egui::pos2(sidebar_rect.min.x + 8.0, sidebar_rect.min.y + 10.0);
    painter.circle_filled(dot_pos, 3.0, accent_secondary);
}

fn render_general(ui: &mut egui::Ui, state: &mut LauncherAppState, tokens: &ThemeTokens) {
    card_frame(tokens).show(ui, |ui| {
        ui.label(
            egui::RichText::new("Memory & Read-Only Instance Directory")
                .size(17.0)
                .strong(),
        );
        ui.add_space(10.0);

        egui::Grid::new("rust_settings_general_grid")
            .num_columns(2)
            .spacing([18.0, 10.0])
            .show(ui, |ui| {
                ui.label("Default Min RAM (MB)");
                ui.add(
                    egui::DragValue::new(&mut state.min_ram_draft)
                        .range(MIN_RAM_MB..=MAX_RAM_MB)
                        .speed(128.0)
                        .suffix(" MB"),
                );
                ui.end_row();

                ui.label("Default Max RAM (MB)");
                ui.add(
                    egui::DragValue::new(&mut state.max_ram_draft)
                        .range(MIN_RAM_MB..=MAX_RAM_MB)
                        .speed(128.0)
                        .suffix(" MB"),
                );
                ui.end_row();

                ui.label("Custom Instances Directory (Read-Only)");
                ui.vertical(|ui| {
                    ui.add(
                        egui::TextEdit::singleline(&mut state.custom_dir_draft)
                            .hint_text("Leave empty to read legacy LuminaData\\instances")
                            .desired_width(380.0),
                    );
                    ui.label(
                        egui::RichText::new(
                            "Must be an absolute path without '..' traversal. Rust never writes to this directory.",
                        )
                        .size(11.0)
                        .color(tokens.text_muted),
                    );
                });
                ui.end_row();
            });

        ui.add_space(12.0);
        ui.horizontal_wrapped(|ui| {
            if ui.button("Save & Validate Settings").clicked() {
                state.apply_general_preferences();
            }
            if state.settings.custom_instances_dir.is_some()
                && ui.button("Use Legacy Instances Path").clicked()
            {
                state.clear_custom_instances_dir();
            }
            if ui.button("Reset Rust Settings").clicked() {
                state.reset_rust_settings();
            }
        });
    });

    ui.add_space(tokens.panel_gap);

    card_frame(tokens).show(ui, |ui| {
        ui.label(
            egui::RichText::new("Storage Isolation & Legacy Compatibility")
                .size(16.0)
                .strong(),
        );
        ui.add_space(8.0);
        egui::Grid::new("storage_isolation_grid")
            .num_columns(2)
            .spacing([16.0, 6.0])
            .show(ui, |ui| {
                ui.label(egui::RichText::new("Rust Settings File").color(tokens.text_muted));
                ui.label(state.settings_path.to_string_lossy().as_ref());
                ui.end_row();

                ui.label(egui::RichText::new("Read-Only Instances Root").color(tokens.text_muted));
                ui.label(state.active_instances_root().to_string_lossy().as_ref());
                ui.end_row();

                ui.label(egui::RichText::new("Legacy Electron Config").color(tokens.text_muted));
                ui.label(
                    egui::RichText::new(
                        "Isolated — LuminaData\\config.json and account tokens are never read or overwritten.",
                    )
                    .color(tokens.success),
                );
                ui.end_row();
            });
    });
}

fn render_migration(ui: &mut egui::Ui, state: &mut LauncherAppState, tokens: &ThemeTokens) {
    card_frame(tokens).show(ui, |ui| {
        ui.label(
            egui::RichText::new("Java Runtime Manager & App Updates")
                .size(17.0)
                .strong(),
        );
        ui.add_space(6.0);
        ui.label(
            egui::RichText::new(
                "Discover Java paths from JAVA_HOME and PATH. Versions and compatibility are not checked yet.",
            )
            .size(12.5)
            .color(tokens.text_secondary),
        );
        ui.add_space(10.0);
        ui.horizontal_wrapped(|ui| {
            if ui.button("Find Java candidates").clicked() {
                state.java_candidates = Some(luminamc_core::discover_java_from_environment());
            }
            disabled_unmigrated_button(
                ui,
                tokens,
                "Install Adoptium Temurin",
                "Java runtime downloading is not migrated to Rust yet.",
            );
            disabled_unmigrated_button(
                ui,
                tokens,
                "Check Launcher Updates",
                "GitHub release update checking is not migrated to Rust yet.",
            );
        });
        if let Some(candidates) = &state.java_candidates {
            if candidates.is_empty() { ui.label("No Java executable found in JAVA_HOME or PATH."); }
            for path in candidates { ui.label(path.display().to_string()); }
        }
    });

    ui.add_space(tokens.panel_gap);

    card_frame(tokens).show(ui, |ui| {
        ui.label(
            egui::RichText::new("Migration Status (Experimental Slice 1)")
                .size(16.0)
                .strong(),
        );
        ui.add_space(8.0);
        for (item, status, ok) in [
            (
                "Native Rust desktop window (eframe/egui, no Node or WebView)",
                "Implemented",
                true,
            ),
            (
                "Home, Instances, and Appearance/Settings navigation",
                "Implemented",
                true,
            ),
            (
                "Classic / Refined / Modrinth selector + accent persistence",
                "Implemented",
                true,
            ),
            (
                "Read-only instance.json parsing & safe path boundary checks",
                "Implemented",
                true,
            ),
            (
                "Isolated Rust-owned settings file (LuminaRust\\settings.json)",
                "Implemented",
                true,
            ),
            (
                "Minecraft launching, backup & mod loaders",
                "Not migrated yet",
                false,
            ),
            (
                "Modrinth / CurseForge catalog downloads & .mrpack import",
                "Not migrated yet",
                false,
            ),
            (
                "Microsoft OAuth2, offline accounts & 3D Skin Studio",
                "Not migrated yet",
                false,
            ),
            (
                "Adoptium Java runtime manager & live game console",
                "Not migrated yet",
                false,
            ),
        ] {
            ui.horizontal(|ui| {
                pill(
                    ui,
                    status,
                    if ok {
                        tokens.success.gamma_multiply(0.18)
                    } else {
                        tokens.warning.gamma_multiply(0.16)
                    },
                    if ok {
                        tokens.success.gamma_multiply(0.45)
                    } else {
                        tokens.warning.gamma_multiply(0.45)
                    },
                    if ok { tokens.success } else { tokens.warning },
                    10,
                );
                ui.label(
                    egui::RichText::new(item)
                        .size(12.5)
                        .color(tokens.text_primary),
                );
            });
            ui.add_space(4.0);
        }
    });
}
