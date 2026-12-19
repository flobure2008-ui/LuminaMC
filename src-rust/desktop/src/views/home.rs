use crate::state::{InstanceOrigin, LauncherAppState, NavScreen, SettingsSection};
use crate::theme::{ThemeTokens, card_frame, hero_frame, parse_hex_color};
use eframe::egui::{self, Button, RichText, Stroke, Ui, vec2};

fn create(state: &mut LauncherAppState) {
    state.active_screen = NavScreen::Instances;
    state.show_create_vanilla_panel = true;
    if state.catalog_versions.is_empty()
        && !matches!(state.catalog_status, crate::state::CatalogStatus::Loading)
    {
        state.start_fetch_version_catalog();
    }
}

fn hero(ui: &mut Ui, state: &mut LauncherAppState, t: &ThemeTokens) {
    let selected = state.selected_instance().cloned();
    let active = selected.as_ref();
    let accent = active.map_or(t.accent_primary, |i| {
        parse_hex_color(&i.accent_color, t.accent_primary)
    });
    hero_frame(t, accent).show(ui, |ui| {
        ui.set_min_width(ui.available_width());
        ui.set_min_height(166.);
        let id = egui::Id::unique("home_landscape");
        let ctx = ui.ctx().clone();
        let texture = ctx
            .data(|d| d.get_temp::<egui::TextureHandle>(id))
            .or_else(|| {
                let img = image::load_from_memory(include_bytes!(
                    "../../../../public/skin-studio-background.png"
                ))
                .ok()?
                .into_rgba8();
                let pixels = egui::ColorImage::from_rgba_unmultiplied(
                    [img.width() as usize, img.height() as usize],
                    img.as_raw(),
                );
                let handle = ctx.load_texture("landscape", pixels, egui::TextureOptions::LINEAR);
                ctx.data_mut(|d| d.insert_temp(id, handle.clone()));
                Some(handle)
            });
        if let Some(texture) = texture {
            let rect = egui::Rect::from_min_size(ui.cursor().min, vec2(ui.available_width(), 166.));
            let h = (166. / rect.width() * 0.75).min(1.);
            egui::Image::new(&texture)
                .uv(egui::Rect::from_min_size(
                    egui::pos2(0., 0.46 - h / 2.),
                    vec2(1., h),
                ))
                .corner_radius(t.control_radius)
                .tint(egui::Color32::from_gray(148))
                .paint_at(ui, rect);
        }
        egui::Frame::new().inner_margin(14).show(ui, |ui| {
            ui.label(
                RichText::new(if active.is_some() {
                    "SELECTED INSTANCE"
                } else {
                    "GET STARTED"
                })
                .size(11.)
                .strong()
                .color(egui::Color32::WHITE),
            );
            if let Some(i) = active {
                ui.add(egui::Label::new(RichText::new(&i.name).size(24.).strong()).truncate())
                    .on_hover_text(&i.name);
                ui.label(format!(
                    "Minecraft {}  ·  {} {}  ·  {:.1} GB RAM",
                    i.mc_version,
                    i.loader,
                    i.loader_version,
                    i.max_ram_mb as f32 / 1024.
                ));
                ui.label(format!(
                    "{} mods  ·  {} shaders  ·  {} worlds  ·  {} min played",
                    i.counts.mods, i.counts.shaders, i.counts.worlds, i.playtime_minutes
                ));
                ui.add_space(8.);
                let writable = state.selected_instance_origin()
                    == Some(InstanceOrigin::RustWorkspace)
                    && i.loader == "vanilla";
                let action = if i.is_installed {
                    "Verify and repair"
                } else {
                    "Download game files"
                };
                ui.horizontal_wrapped(|ui| {
                    if writable
                        && ui
                            .add_enabled(
                                !state.install_state.is_running(),
                                Button::new(RichText::new(action).strong())
                                    .fill(t.accent_primary)
                                    .min_size(vec2(150., 34.)),
                            )
                            .clicked()
                    {
                        state.start_install_or_repair_selected();
                    }
                    if ui
                        .add(Button::new("Instance details").min_size(vec2(120., 34.)))
                        .clicked()
                    {
                        state.instance_search.clear();
                        state.active_screen = NavScreen::Instances;
                    }
                });
            } else {
                ui.heading("Set up Minecraft");
                ui.label("Create a Vanilla instance or choose an existing folder below.");
                ui.add_space(12.);
                if ui
                    .add_enabled(
                        !state.install_state.is_running(),
                        Button::new("Create instance")
                            .fill(t.accent_primary)
                            .min_size(vec2(150., 34.)),
                    )
                    .clicked()
                {
                    create(state);
                }
            }
        });
    });
}

fn setup(ui: &mut Ui, state: &mut LauncherAppState, t: &ThemeTokens) {
    card_frame(t).show(ui,|ui|{
        ui.set_min_width(ui.available_width());
        ui.set_min_height(174.);
        ui.heading("Launch checklist");
        ui.separator();
        let java = match &state.java_candidates {
            None=>"Unchecked",
            Some(paths) if paths.is_empty()=>"None found",
            Some(_)=>"Found · unverified",
        };
        let files=match state.selected_instance(){
            None=>"No instance",
            Some(i) if matches!(&state.install_state,crate::state::InstallTaskState::Running{instance_id,..} if instance_id==&i.id)=>"In progress",
            Some(i) if i.is_installed=>"Marked installed",
            Some(_)=>"Not installed",
        };
        for (label,value) in [("Account","Unavailable"),("Java",java),("Game files",files)]{
            ui.horizontal(|ui|{
                ui.strong(label);
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center),|ui|{ui.colored_label(t.text_secondary,value);});
            });
        }
        if ui.button("Check Java paths").clicked(){state.java_candidates=Some(luminamc_core::discover_java_from_environment());}
        ui.label(RichText::new("Use the existing launcher to sign in and play.").size(12.).color(t.warning));
    });
}

pub fn render(ui: &mut Ui, state: &mut LauncherAppState, t: &ThemeTokens) {
    ui.label(RichText::new("Home").size(26.).strong());
    ui.colored_label(
        t.text_secondary,
        "Manage Vanilla downloads here. Existing launcher profiles stay read-only.",
    );
    ui.add_space(8.);
    let width = ui.available_width();
    if width >= 740. {
        ui.horizontal_top(|ui| {
            let left = width * 0.57;
            ui.allocate_ui_with_layout(
                vec2(left, 0.),
                egui::Layout::top_down(egui::Align::Min),
                |ui| hero(ui, state, t),
            );
            ui.vertical(|ui| setup(ui, state, t));
        });
    } else {
        hero(ui, state, t);
        setup(ui, state, t);
    }
    ui.add_space(t.panel_gap);
    super::instances::download_status(ui, state, t);
    ui.horizontal_wrapped(|ui| {
        ui.heading(format!(
            "My instances ({})",
            state.instance_scan.instances.len()
        ));
        if !state.instance_scan.instances.is_empty()
            && ui
                .add_enabled(
                    !state.install_state.is_running(),
                    Button::new("Create instance"),
                )
                .clicked()
        {
            create(state);
        }
        if ui.button("Refresh").clicked() {
            state.refresh_instances_with_notice();
        }
        if ui.button("View all").clicked() {
            state.instance_search.clear();
            state.active_screen = NavScreen::Instances;
        }
    });
    let count = (width / 205.).floor().clamp(1., 4.) as usize;
    let mut choice = None;
    ui.columns(count, |cols| {
        for (col, i) in cols.iter_mut().zip(&state.instance_scan.instances) {
            let selected = state.selected_instance().is_some_and(|s| s.id == i.id);
            let name = format!("{}\n{}  ·  {}", i.name, i.mc_version, i.loader);
            let button = Button::new(name)
                .wrap()
                .fill(if selected {
                    t.card_elevated
                } else {
                    t.card_fill
                })
                .stroke(Stroke::new(
                    1.,
                    if selected {
                        t.accent_secondary
                    } else {
                        t.border_subtle
                    },
                ))
                .corner_radius(t.control_radius);
            if col
                .add_sized([col.available_width(), 64.], button)
                .on_hover_text(&i.name)
                .clicked()
            {
                choice = Some(i.id.clone());
            }
        }
    });
    if let Some(id) = choice {
        state.select_instance(&id);
    }
    ui.add_space(t.panel_gap);
    ui.heading("Quick access");
    ui.columns(3, |cols| {
        for (col, (label, section)) in cols.iter_mut().zip([
            ("Java & updates", SettingsSection::Migration),
            ("Memory & folders", SettingsSection::General),
            ("Appearance", SettingsSection::Appearance),
        ]) {
            if col
                .add_sized(
                    [col.available_width(), 48.],
                    Button::new(label)
                        .fill(t.card_fill)
                        .corner_radius(t.control_radius),
                )
                .clicked()
            {
                state.settings_section = section;
                state.active_screen = NavScreen::Settings;
            }
        }
    });
}
