# LuminaMC: Minecraft Java Edition Launcher for Windows and Linux

[Download LuminaMC](https://github.com/flobure2008-ui/LuminaMC/releases/latest) · [Installation](#download-and-install) · [Français](#installation-en-français)

LuminaMC is a free, open-source **Minecraft Java Edition launcher** for **Windows 11 and Linux (x64)**. Keep vanilla and modded Minecraft in separate instances, browse mods on Modrinth and CurseForge, and use Fabric, Forge, NeoForge, or Quilt where supported by your Minecraft version.

## Download and install

You do **not** need Node.js or Git to use the launcher. Download it from [GitHub Releases](https://github.com/flobure2008-ui/LuminaMC/releases/latest), not from GitHub’s **Code → Download ZIP** button.

| Your system | Download from the latest stable release |
| --- | --- |
| Windows 11 (64-bit) | **`LuminaMC-Setup-…exe`** for the installer, or **`LuminaMC-Portable-…exe`** to run without installing |
| Debian, Ubuntu, and related Linux distributions | **`…_amd64.deb`** |
| Fedora and other RPM-based distributions | **`…x86_64.rpm`** |
| Arch Linux and compatible distributions | **`….pacman`** package |
| Other x64 Linux setups | **`…x86_64.AppImage`** or the **`…tar.gz`** portable archive |

On Windows, open the installer after verifying the download. Current Windows releases are unsigned and may trigger a SmartScreen warning. The release page includes `SHA256SUMS.txt` to check the downloaded file. On Linux, install the package using your distribution’s package manager. For the AppImage, make the file executable and run it; for the tar.gz archive, extract it and start `luminamc` from the extracted folder. ARM and macOS downloads are not currently published.

Open LuminaMC, choose a Minecraft version and modloader, create an instance, download its game files, and select **Play**. For authenticated Java Edition play, sign in with a Microsoft account that owns Minecraft Java Edition.

## Features

- **Separate instances** for vanilla and modded Minecraft. Each instance has its own game content and settings.
- **Modrinth and CurseForge browsing** for supported mods and packs. Modrinth `.mrpack` is supported; installing CurseForge modpacks is not supported in the current release.
- **Instance repair and backups.** Check official game files, repair supported files, and back up your worlds and settings.
- **Automatic Java setup** for supported Minecraft versions, with the option to select a local Java runtime.
- **English and French** interface, customizable themes, a 3D skin preview, and live game logs.

The [Rust preview](https://github.com/flobure2008-ui/LuminaMC/releases/tag/rust-preview-1.1.0-alpha.1) is optional and experimental. It still uses Electron and adds a Rust helper for inventory scanning. Use the stable release for everyday play.

## Installation en français

LuminaMC est un **lanceur Minecraft Édition Java** open source pour **Windows 11 et Linux (x64)**. Téléchargez l’installateur Windows ou le paquet Linux adapté depuis la [dernière version stable](https://github.com/flobure2008-ui/LuminaMC/releases/latest). Vous pouvez changer la langue dans les paramètres. Consultez le tableau ci-dessus pour choisir le bon fichier.

## Build from source

This section is for contributors, not players. The GitHub build uses Node.js 22.

```bash
git clone https://github.com/flobure2008-ui/LuminaMC.git
cd LuminaMC
npm ci
npm run dev
```

- **Build and run locally:** `npm run build` then `npm start`.
- **Build packages:** `npm run dist` on Windows, or `npm run dist:linux` on Linux. Use `npm run dist:linux-all` when the required Linux packaging tools are installed.
- **Run tests:** `node --test tests/*.test.cjs`; type-check with `npx tsc --noEmit`.
- **Report a bug:** [Open an issue](https://github.com/flobure2008-ui/LuminaMC/issues) with your OS, LuminaMC version, and steps to reproduce.

## License and affiliation

LuminaMC is available under the [MIT License](LICENSE). It is an independent launcher and is not affiliated with Mojang or Microsoft. It is not Minecraft itself.
