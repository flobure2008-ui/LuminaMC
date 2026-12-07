#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod state;
mod theme;
mod views;

use eframe::egui::{self, ColorImage, IconData, TextureHandle, TextureOptions};

use state::LauncherAppState;
use theme::{ThemeTokens, apply_egui_theme};

const EMBEDDED_ICON_PNG: &[u8] = include_bytes!("../../../assets/icon.png");

fn load_embedded_icon() -> Option<(IconData, ColorImage)> {
    let image = image::load_from_memory(EMBEDDED_ICON_PNG)
        .ok()?
        .into_rgba8();
    let (width, height) = image.dimensions();
    let rgba = image.into_raw();
    let icon_data = IconData {
        rgba: rgba.clone(),
        width,
        height,
    };
    let color_image = ColorImage::from_rgba_unmultiplied([width as usize, height as usize], &rgba);
    Some((icon_data, color_image))
}

struct LuminaDesktopApp {
    state: LauncherAppState,
    logo_image: Option<ColorImage>,
    logo_texture: Option<TextureHandle>,
    last_theme_signature: Option<(
        luminamc_core::InterfaceStyle,
        luminamc_core::ThemeAccent,
        u8,
    )>,
}

impl LuminaDesktopApp {
    fn new(logo_image: Option<ColorImage>) -> Self {
        Self {
            state: LauncherAppState::load_default(),
            logo_image,
            logo_texture: None,
            last_theme_signature: None,
        }
    }
}

impl eframe::App for LuminaDesktopApp {
    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let ctx = ui.ctx().clone();
        if self.logo_texture.is_none()
            && let Some(image) = self.logo_image.take()
        {
            self.logo_texture =
                Some(ctx.load_texture("luminamc-logo", image, TextureOptions::LINEAR));
        }

        self.state.poll_background_tasks();
        if self.state.has_background_work() {
            ctx.request_repaint_after(std::time::Duration::from_millis(100));
        }
        let tokens = ThemeTokens::from_settings(&self.state.settings);
        let signature = (
            self.state.settings.interface_style,
            self.state.settings.theme_accent,
            self.state.settings.glass_intensity,
        );
        if self.last_theme_signature != Some(signature) {
            apply_egui_theme(&ctx, &tokens);
            self.last_theme_signature = Some(signature);
        }

        views::render_shell(ui, &mut self.state, &tokens, self.logo_texture.as_ref());
    }
}

fn main() -> eframe::Result<()> {
    let decoded = load_embedded_icon();
    let (window_icon, logo_image) = match decoded {
        Some((icon, image)) => (Some(icon), Some(image)),
        None => (None, None),
    };

    let mut viewport = egui::ViewportBuilder::default()
        .with_inner_size([1180.0, 760.0])
        .with_min_inner_size([860.0, 580.0])
        .with_title("LuminaMC — Experimental Native Rust Launcher");

    if let Some(icon) = window_icon {
        viewport = viewport.with_icon(std::sync::Arc::new(icon));
    }

    let options = eframe::NativeOptions {
        viewport,
        ..Default::default()
    };

    eframe::run_native(
        "LuminaMC",
        options,
        Box::new(|_cc| Ok(Box::new(LuminaDesktopApp::new(logo_image)))),
    )
}
