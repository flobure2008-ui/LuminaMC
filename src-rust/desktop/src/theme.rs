use eframe::egui::{self, Color32, CornerRadius, Frame, Margin, Stroke, Vec2, Visuals};
use luminamc_core::{InterfaceStyle, RustLauncherSettings, ThemeAccent};

use crate::state::NOT_MIGRATED_LEGACY_NOTE;

#[derive(Clone, Debug)]
pub struct ThemeTokens {
    pub style: InterfaceStyle,
    pub accent_primary: Color32,
    pub accent_secondary: Color32,
    pub bg_deep: Color32,
    pub bg_sidebar: Color32,
    pub bg_stage: Color32,
    pub card_fill: Color32,
    pub card_elevated: Color32,
    pub border_subtle: Color32,
    pub border_strong: Color32,
    pub text_primary: Color32,
    pub text_secondary: Color32,
    pub text_muted: Color32,
    pub success: Color32,
    pub warning: Color32,
    pub danger: Color32,
    pub card_radius: u8,
    pub control_radius: u8,
    pub card_padding: i8,
    pub panel_gap: f32,
}

impl ThemeTokens {
    pub fn from_settings(settings: &RustLauncherSettings) -> Self {
        let (accent_primary, accent_secondary) = accent_pair(settings.theme_accent);
        let intensity = settings.glass_intensity as f32;
        let surface_alpha = ((intensity - 8.0) / 34.0 * 32.0).round() as u8;

        match settings.interface_style {
            InterfaceStyle::Classic => Self {
                style: InterfaceStyle::Classic,
                accent_primary,
                accent_secondary,
                bg_deep: Color32::from_rgb(7, 10, 20),
                bg_sidebar: Color32::from_rgb(13, 19, 34),
                bg_stage: Color32::from_rgb(11, 16, 30),
                card_fill: Color32::from_rgb(
                    18 + (surface_alpha / 6),
                    24 + (surface_alpha / 5),
                    42 + (surface_alpha / 4),
                ),
                card_elevated: Color32::from_rgb(26, 35, 58),
                border_subtle: Color32::from_rgba_unmultiplied(255, 255, 255, 28),
                border_strong: Color32::from_rgba_unmultiplied(255, 255, 255, 58),
                text_primary: Color32::from_rgb(248, 250, 252),
                text_secondary: Color32::from_rgb(156, 174, 199),
                text_muted: Color32::from_rgb(106, 121, 145),
                success: Color32::from_rgb(16, 185, 129),
                warning: Color32::from_rgb(245, 158, 11),
                danger: Color32::from_rgb(244, 63, 94),
                card_radius: 14,
                control_radius: 10,
                card_padding: 18,
                panel_gap: 14.0,
            },
            InterfaceStyle::Refined => Self {
                style: InterfaceStyle::Refined,
                accent_primary,
                accent_secondary,
                bg_deep: Color32::from_rgb(12, 17, 27),
                bg_sidebar: Color32::from_rgb(16, 22, 35),
                bg_stage: Color32::from_rgb(15, 21, 33),
                card_fill: Color32::from_rgb(
                    22 + (surface_alpha / 8),
                    30 + (surface_alpha / 8),
                    46 + (surface_alpha / 7),
                ),
                card_elevated: Color32::from_rgb(30, 40, 60),
                border_subtle: Color32::from_rgba_unmultiplied(195, 214, 245, 22),
                border_strong: Color32::from_rgba_unmultiplied(195, 214, 245, 44),
                text_primary: Color32::from_rgb(244, 247, 252),
                text_secondary: Color32::from_rgb(162, 176, 198),
                text_muted: Color32::from_rgb(110, 124, 146),
                success: Color32::from_rgb(52, 211, 153),
                warning: Color32::from_rgb(251, 191, 36),
                danger: Color32::from_rgb(251, 113, 133),
                card_radius: 12,
                control_radius: 9,
                card_padding: 20,
                panel_gap: 16.0,
            },
            InterfaceStyle::Modrinth => Self {
                style: InterfaceStyle::Modrinth,
                accent_primary,
                accent_secondary,
                bg_deep: Color32::from_rgb(15, 18, 25),
                bg_sidebar: Color32::from_rgb(18, 22, 31),
                bg_stage: Color32::from_rgb(22, 27, 37),
                card_fill: Color32::from_rgb(
                    29 + (surface_alpha / 10),
                    35 + (surface_alpha / 10),
                    47 + (surface_alpha / 10),
                ),
                card_elevated: Color32::from_rgb(38, 46, 61),
                border_subtle: Color32::from_rgba_unmultiplied(138, 151, 172, 38),
                border_strong: Color32::from_rgba_unmultiplied(138, 151, 172, 68),
                text_primary: Color32::from_rgb(242, 245, 250),
                text_secondary: Color32::from_rgb(160, 172, 190),
                text_muted: Color32::from_rgb(112, 124, 143),
                success: Color32::from_rgb(27, 217, 106),
                warning: Color32::from_rgb(245, 158, 11),
                danger: Color32::from_rgb(244, 63, 94),
                card_radius: 8,
                control_radius: 7,
                card_padding: 14,
                panel_gap: 10.0,
            },
        }
    }
}

pub fn accent_pair(accent: ThemeAccent) -> (Color32, Color32) {
    match accent {
        ThemeAccent::Indigo => (
            Color32::from_rgb(99, 102, 241),
            Color32::from_rgb(56, 189, 248),
        ),
        ThemeAccent::Cyan => (
            Color32::from_rgb(6, 182, 212),
            Color32::from_rgb(59, 130, 246),
        ),
        ThemeAccent::Emerald => (
            Color32::from_rgb(16, 185, 129),
            Color32::from_rgb(20, 184, 166),
        ),
        ThemeAccent::Rose => (
            Color32::from_rgb(244, 63, 94),
            Color32::from_rgb(236, 72, 153),
        ),
        ThemeAccent::Violet => (
            Color32::from_rgb(139, 92, 246),
            Color32::from_rgb(217, 70, 239),
        ),
    }
}

pub fn parse_hex_color(hex: &str, fallback: Color32) -> Color32 {
    let trimmed = hex.trim();
    if trimmed.len() == 7
        && trimmed.starts_with('#')
        && let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&trimmed[1..3], 16),
            u8::from_str_radix(&trimmed[3..5], 16),
            u8::from_str_radix(&trimmed[5..7], 16),
        )
    {
        return Color32::from_rgb(r, g, b);
    }
    fallback
}

pub fn apply_egui_theme(ctx: &egui::Context, tokens: &ThemeTokens) {
    ctx.set_theme(egui::Theme::Dark);
    let mut style = (*ctx.style_of(egui::Theme::Dark)).clone();
    let mut visuals = Visuals::dark();

    visuals.panel_fill = tokens.bg_deep;
    visuals.window_fill = tokens.bg_stage;
    visuals.extreme_bg_color = tokens.bg_deep;
    visuals.faint_bg_color = tokens.card_fill;
    visuals.override_text_color = Some(tokens.text_primary);

    visuals.selection.bg_fill = tokens.accent_primary.gamma_multiply(0.35);
    visuals.selection.stroke = Stroke::new(1.0, tokens.accent_secondary);

    let radius = CornerRadius::same(tokens.control_radius);
    visuals.widgets.noninteractive.bg_fill = tokens.card_fill;
    visuals.widgets.noninteractive.weak_bg_fill = tokens.card_fill;
    visuals.widgets.noninteractive.bg_stroke = Stroke::new(1.0, tokens.border_subtle);
    visuals.widgets.noninteractive.fg_stroke = Stroke::new(1.0, tokens.text_secondary);
    visuals.widgets.noninteractive.corner_radius = radius;

    visuals.widgets.inactive.bg_fill = tokens.card_elevated;
    visuals.widgets.inactive.weak_bg_fill = tokens.card_fill;
    visuals.widgets.inactive.bg_stroke = Stroke::new(1.0, tokens.border_subtle);
    visuals.widgets.inactive.fg_stroke = Stroke::new(1.0, tokens.text_primary);
    visuals.widgets.inactive.corner_radius = radius;

    visuals.widgets.hovered.bg_fill = tokens.card_elevated.gamma_multiply(1.18);
    visuals.widgets.hovered.weak_bg_fill = tokens.card_elevated;
    visuals.widgets.hovered.bg_stroke = Stroke::new(1.0, tokens.border_strong);
    visuals.widgets.hovered.fg_stroke = Stroke::new(1.0, tokens.text_primary);
    visuals.widgets.hovered.corner_radius = radius;

    visuals.widgets.active.bg_fill = tokens.accent_primary.gamma_multiply(0.45);
    visuals.widgets.active.bg_stroke = Stroke::new(1.2, tokens.accent_secondary);
    visuals.widgets.active.fg_stroke = Stroke::new(1.2, Color32::WHITE);
    visuals.widgets.active.corner_radius = radius;

    style.visuals = visuals;
    style.spacing.item_spacing = match tokens.style {
        InterfaceStyle::Modrinth => Vec2::new(8.0, 8.0),
        InterfaceStyle::Refined => Vec2::new(10.0, 10.0),
        InterfaceStyle::Classic => Vec2::new(10.0, 10.0),
    };
    style.spacing.button_padding = match tokens.style {
        InterfaceStyle::Modrinth => Vec2::new(10.0, 6.0),
        InterfaceStyle::Refined => Vec2::new(12.0, 8.0),
        InterfaceStyle::Classic => Vec2::new(12.0, 7.0),
    };
    ctx.set_style_of(egui::Theme::Dark, style);
}

pub fn card_frame(tokens: &ThemeTokens) -> Frame {
    Frame::new()
        .fill(tokens.card_fill)
        .stroke(Stroke::new(1.0, tokens.border_subtle))
        .corner_radius(CornerRadius::same(tokens.card_radius))
        .inner_margin(Margin::same(tokens.card_padding))
}

pub fn hero_frame(tokens: &ThemeTokens, accent: Color32) -> Frame {
    let border = match tokens.style {
        InterfaceStyle::Classic => accent.gamma_multiply(0.55),
        InterfaceStyle::Refined => tokens.border_strong,
        InterfaceStyle::Modrinth => tokens.border_strong,
    };
    let fill = match tokens.style {
        InterfaceStyle::Classic => Color32::from_rgb(20, 28, 50),
        InterfaceStyle::Refined => Color32::from_rgb(23, 31, 49),
        InterfaceStyle::Modrinth => Color32::from_rgb(28, 35, 47),
    };
    Frame::new()
        .fill(fill)
        .stroke(Stroke::new(1.2, border))
        .corner_radius(CornerRadius::same(tokens.card_radius))
        .inner_margin(Margin::same(tokens.card_padding + 4))
}

pub fn pill(
    ui: &mut egui::Ui,
    text: &str,
    fill: Color32,
    border: Color32,
    fg: Color32,
    radius: u8,
) {
    Frame::new()
        .fill(fill)
        .stroke(Stroke::new(1.0, border))
        .corner_radius(CornerRadius::same(radius))
        .inner_margin(Margin::symmetric(9, 4))
        .show(ui, |ui| {
            ui.label(egui::RichText::new(text).size(11.5).strong().color(fg));
        });
}

/// Render a visibly disabled button with a clear "not migrated yet" explanation.
pub fn disabled_unmigrated_button(
    ui: &mut egui::Ui,
    tokens: &ThemeTokens,
    label: &str,
    explanation: &str,
) {
    let button = egui::Button::new(
        egui::RichText::new(format!("{label}  (Not migrated yet)"))
            .size(12.5)
            .color(tokens.text_muted),
    )
    .fill(tokens.card_elevated.gamma_multiply(0.55))
    .stroke(Stroke::new(1.0, tokens.border_subtle))
    .corner_radius(CornerRadius::same(tokens.control_radius));

    let response = ui.add_enabled(false, button);
    response.on_disabled_hover_text(format!("{explanation}\n\n{NOT_MIGRATED_LEGACY_NOTE}"));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn theme_tokens_differentiate_classic_refined_and_modrinth() {
        let classic = ThemeTokens::from_settings(&RustLauncherSettings {
            interface_style: InterfaceStyle::Classic,
            ..RustLauncherSettings::default()
        });
        let refined = ThemeTokens::from_settings(&RustLauncherSettings {
            interface_style: InterfaceStyle::Refined,
            ..RustLauncherSettings::default()
        });
        let modrinth = ThemeTokens::from_settings(&RustLauncherSettings {
            interface_style: InterfaceStyle::Modrinth,
            ..RustLauncherSettings::default()
        });

        assert_ne!(classic.bg_stage, modrinth.bg_stage);
        assert_ne!(classic.border_subtle, refined.border_subtle);
        assert!(modrinth.card_radius < classic.card_radius);
        assert!(modrinth.panel_gap < refined.panel_gap);
    }

    #[test]
    fn parses_valid_hex_colors_and_falls_back_safely() {
        let fallback = Color32::from_rgb(1, 2, 3);
        assert_eq!(
            parse_hex_color("#38bdf8", fallback),
            Color32::from_rgb(0x38, 0xbd, 0xf8)
        );
        assert_eq!(parse_hex_color("invalid", fallback), fallback);
    }
}
