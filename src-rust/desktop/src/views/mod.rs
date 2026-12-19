pub mod home;
pub mod instances;
pub mod settings;

use eframe::egui::{self, Color32, CornerRadius, Frame, Margin, Stroke, TextureHandle, Vec2};
use luminamc_core::InterfaceStyle;

use crate::state::{LauncherAppState, NOT_MIGRATED_LEGACY_NOTE, NavScreen};
use crate::theme::{ThemeTokens, disabled_unmigrated_button, pill};

pub fn render_shell(
    ui: &mut egui::Ui,
    state: &mut LauncherAppState,
    tokens: &ThemeTokens,
    logo_texture: Option<&TextureHandle>,
) {
    // Top Branded Header
    egui::Panel::top("lumina_header")
        .exact_size(52.0)
        .frame(
            Frame::new()
                .fill(tokens.bg_sidebar)
                .stroke(Stroke::new(1.0, tokens.border_subtle))
                .inner_margin(Margin::symmetric(16, 8)),
        )
        .show(ui, |ui| {
            ui.horizontal_centered(|ui| {
                if let Some(tex) = logo_texture {
                    ui.image((tex.id(), Vec2::splat(28.0)));
                    ui.add_space(6.0);
                }
                ui.label(
                    egui::RichText::new("LUMINA")
                        .size(16.0)
                        .strong()
                        .color(tokens.text_primary),
                );
                ui.label(
                    egui::RichText::new("MC")
                        .size(16.0)
                        .strong()
                        .color(tokens.accent_secondary),
                );
                ui.add_space(6.0);
                pill(
                    ui,
                    "EXPERIMENTAL NATIVE RUST",
                    tokens.accent_primary.gamma_multiply(0.18),
                    tokens.accent_primary.gamma_multiply(0.45),
                    tokens.accent_secondary,
                    12,
                );
                pill(
                    ui,
                    &format!("Style: {}", state.settings.interface_style.label()),
                    tokens.card_elevated,
                    tokens.border_subtle,
                    tokens.text_secondary,
                    12,
                );

                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    let accounts_btn = egui::Button::new(
                        egui::RichText::new("Accounts (Not migrated yet)")
                            .size(12.0)
                            .color(tokens.text_muted),
                    )
                    .fill(tokens.card_fill)
                    .stroke(Stroke::new(1.0, tokens.border_subtle))
                    .corner_radius(CornerRadius::same(14));
                    ui.add_enabled(false, accounts_btn).on_disabled_hover_text(
                        format!(
                            "Account login and tokens remain isolated in the legacy Electron launcher.\n\n{NOT_MIGRATED_LEGACY_NOTE}"
                        ),
                    );
                });
            });
        });

    // Left Navigation Sidebar
    let sidebar_width = match tokens.style {
        InterfaceStyle::Modrinth => 228.0,
        InterfaceStyle::Refined => 246.0,
        InterfaceStyle::Classic => 252.0,
    };

    egui::Panel::left("lumina_sidebar")
        .exact_size(sidebar_width)
        .resizable(false)
        .frame(
            Frame::new()
                .fill(tokens.bg_sidebar)
                .stroke(Stroke::new(1.0, tokens.border_subtle))
                .inner_margin(Margin::same(12)),
        )
        .show(ui, |ui| {
            ui.label(
                egui::RichText::new("NAVIGATION")
                    .size(10.5)
                    .strong()
                    .color(tokens.text_muted),
            );
            ui.add_space(6.0);

            nav_button(
                ui,
                tokens,
                state.active_screen == NavScreen::Home,
                "Home",
                None,
                || state.active_screen = NavScreen::Home,
            );
            nav_button(
                ui,
                tokens,
                state.active_screen == NavScreen::Instances,
                "Instances",
                Some(state.instance_scan.instances.len().to_string()),
                || state.active_screen = NavScreen::Instances,
            );
            nav_button(
                ui,
                tokens,
                state.active_screen == NavScreen::Settings,
                "Appearance & Settings",
                None,
                || state.active_screen = NavScreen::Settings,
            );

            ui.add_space(10.0);
            ui.label(
                egui::RichText::new("PLANNED MODULES")
                    .size(10.5)
                    .strong()
                    .color(tokens.text_muted),
            );
            ui.add_space(4.0);

            for (label, reason) in [
                (
                    "Modrinth & CurseForge",
                    "Catalog search and 1-click installs are not migrated yet.",
                ),
                (
                    "Skins 3D & Wardrobe",
                    "3D skin preview and wardrobe are not migrated yet.",
                ),
                (
                    "Accounts (MS & Offline)",
                    "Microsoft OAuth2 and account switching are not migrated yet.",
                ),
                (
                    "Live Game Console",
                    "Process stdout/stderr streaming is not migrated yet.",
                ),
            ] {
                disabled_sidebar_nav(ui, tokens, label, reason);
            }

            // Bottom Quick Selected Instance Card
            ui.with_layout(egui::Layout::bottom_up(egui::Align::LEFT), |ui| {
                Frame::new()
                    .fill(tokens.card_fill)
                    .stroke(Stroke::new(1.0, tokens.border_subtle))
                    .corner_radius(CornerRadius::same(tokens.card_radius))
                    .inner_margin(Margin::same(12))
                    .show(ui, |ui| {
                        ui.set_width(ui.available_width());
                        ui.label(
                            egui::RichText::new("SELECTED INSTANCE")
                                .size(10.0)
                                .strong()
                                .color(tokens.text_muted),
                        );
                        ui.add_space(4.0);
                        if let Some(inst) = state.selected_instance().cloned() {
                            ui.label(
                                egui::RichText::new(&inst.name)
                                    .size(13.5)
                                    .strong()
                                    .color(tokens.text_primary),
                            );
                            ui.label(
                                egui::RichText::new(format!(
                                    "MC {} · {}",
                                    inst.mc_version, inst.loader
                                ))
                                .size(11.5)
                                .color(tokens.text_secondary),
                            );
                            ui.add_space(8.0);
                            disabled_unmigrated_button(
                                ui,
                                tokens,
                                "Launch game",
                                "Launching Minecraft is not migrated to Rust yet.",
                            );
                        } else {
                            ui.label(
                                egui::RichText::new("No instance selected")
                                    .size(12.0)
                                    .color(tokens.text_secondary),
                            );
                        }
                    });
            });
        });

    // Main Central Stage
    egui::CentralPanel::default()
        .frame(
            Frame::new()
                .fill(tokens.bg_stage)
                .inner_margin(Margin::same(match tokens.style {
                    InterfaceStyle::Modrinth => 18,
                    InterfaceStyle::Refined => 24,
                    InterfaceStyle::Classic => 22,
                })),
        )
        .show(ui, |ui| {
            if let Some(notice) = state.status_notice.clone() {
                let (bg, border, fg) = if notice.is_error {
                    (
                        tokens.danger.gamma_multiply(0.18),
                        tokens.danger.gamma_multiply(0.55),
                        tokens.danger,
                    )
                } else {
                    (
                        tokens.success.gamma_multiply(0.16),
                        tokens.success.gamma_multiply(0.45),
                        tokens.success,
                    )
                };
                Frame::new()
                    .fill(bg)
                    .stroke(Stroke::new(1.0, border))
                    .corner_radius(CornerRadius::same(tokens.control_radius))
                    .inner_margin(Margin::symmetric(12, 8))
                    .show(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.label(egui::RichText::new(&notice.message).size(12.5).color(fg));
                            ui.with_layout(
                                egui::Layout::right_to_left(egui::Align::Center),
                                |ui| {
                                    if ui.small_button("Dismiss").clicked() {
                                        state.status_notice = None;
                                    }
                                },
                            );
                        });
                    });
                ui.add_space(10.0);
            }

            egui::ScrollArea::vertical()
                .id_salt(format!("stage-{:?}", state.active_screen))
                .auto_shrink([false, false])
                .show(ui, |ui| match state.active_screen {
                    NavScreen::Home => home::render(ui, state, tokens),
                    NavScreen::Instances => instances::render(ui, state, tokens),
                    NavScreen::Settings => settings::render(ui, state, tokens),
                });
        });
}

fn nav_button(
    ui: &mut egui::Ui,
    tokens: &ThemeTokens,
    active: bool,
    label: &str,
    badge: Option<String>,
    on_click: impl FnOnce(),
) {
    let fill = if active {
        match tokens.style {
            InterfaceStyle::Classic => tokens.accent_primary.gamma_multiply(0.28),
            InterfaceStyle::Refined => Color32::from_rgba_unmultiplied(255, 255, 255, 18),
            InterfaceStyle::Modrinth => Color32::from_rgba_unmultiplied(255, 255, 255, 22),
        }
    } else {
        Color32::TRANSPARENT
    };

    let stroke = if active {
        Stroke::new(1.0, tokens.accent_secondary.gamma_multiply(0.65))
    } else {
        Stroke::NONE
    };

    let response = Frame::new()
        .fill(fill)
        .stroke(stroke)
        .corner_radius(CornerRadius::same(tokens.control_radius))
        .inner_margin(Margin::symmetric(10, 8))
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.horizontal(|ui| {
                if active && tokens.style == InterfaceStyle::Modrinth {
                    let (bar, _) =
                        ui.allocate_exact_size(Vec2::new(3.0, 16.0), egui::Sense::hover());
                    ui.painter()
                        .rect_filled(bar, CornerRadius::same(2), tokens.accent_secondary);
                }
                ui.label(
                    egui::RichText::new(label)
                        .size(13.5)
                        .strong()
                        .color(if active {
                            Color32::WHITE
                        } else {
                            tokens.text_secondary
                        }),
                );
                if let Some(count) = badge {
                    ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                        pill(
                            ui,
                            &count,
                            tokens.card_elevated,
                            tokens.border_subtle,
                            tokens.text_primary,
                            10,
                        );
                    });
                }
            });
        })
        .response
        .interact(egui::Sense::click());

    if response.clicked() {
        on_click();
    }
    ui.add_space(3.0);
}

fn disabled_sidebar_nav(ui: &mut egui::Ui, tokens: &ThemeTokens, label: &str, reason: &str) {
    let btn = egui::Button::new(
        egui::RichText::new(format!("{label}  ·  Not migrated yet"))
            .size(11.5)
            .color(tokens.text_muted),
    )
    .fill(Color32::TRANSPARENT)
    .stroke(Stroke::new(1.0, tokens.border_subtle.gamma_multiply(0.45)))
    .corner_radius(CornerRadius::same(tokens.control_radius))
    .min_size(Vec2::new(ui.available_width(), 30.0));

    ui.add_enabled(false, btn)
        .on_disabled_hover_text(format!("{reason}\n\n{NOT_MIGRATED_LEGACY_NOTE}"));
    ui.add_space(2.0);
}
