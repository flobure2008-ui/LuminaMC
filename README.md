<div align="center">
  <img src="public/icon.svg" alt="LuminaMC Logo" width="128" height="128" />
  <h1>LuminaMC Launcher</h1>
  <p><strong>Launcher Minecraft Multiversion Minimaliste & Glassmorphisme</strong></p>
  <p>
    Mods • Shaders • Resource Packs • Datapacks • Modpacks • Modrinth & CurseForge • Skin 3D • Microsoft OAuth2
  </p>
  <p>
    <img src="https://img.shields.io/badge/Electron-34-47848F?style=for-the-badge&logo=electron&logoColor=white" alt="Electron" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black" alt="React" />
    <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Minecraft-1.0_%E2%86%92_26.3+-10B981?style=for-the-badge&logo=minecraft&logoColor=white" alt="Minecraft" />
    <img src="https://img.shields.io/badge/License-MIT-6366F1?style=for-the-badge" alt="License" />
  </p>
</div>

---

## ✨ Fonctionnalités Principales

- **🎮 Multiversion Intégral (`1.0` → `1.21.4` → `26.3+` & Snapshots)**
  - Support natif de toutes les versions officielles Mojang : Releases modernes (`26.3+`, `1.21.x`), versions classiques (`1.7.10`, `1.8.9`, `1.12.2`, `1.0`) et Snapshots.
  - **Flux séparé Téléchargement / Lancement** : Téléchargez d'abord tous les fichiers de l'instance (*Télécharger l'instance*), puis démarrez le jeu instantanément (*Lancer le jeu*).
  - **Support Modloaders** : `Vanilla`, `Fabric`, `NeoForge`, `Forge` et `Quilt`.

- **☕ Gestionnaire Java Automatique (Adoptium Temurin)**
  - Détection et téléchargement automatique en 1 clic de la version exacte de Java requise :
    - **Java 25** pour Minecraft `26.1` / `26.3+`
    - **Java 21 LTS** pour Minecraft `1.20.5` à `1.21.4`
    - **Java 17 LTS** pour Minecraft `1.17` à `1.20.4`
    - **Java 8 Legacy** pour Minecraft `1.0` à `1.16.5` (avec reconstruction automatique des assets virtuels `pre-1.6` et `legacy`).

- **📦 Explorateur Unifié Modrinth & CurseForge**
  - Recherchez, filtrez et installez en 1 clic directement dans vos instances :
    - **Mods** (`.jar`)
    - **Shaders** (`.zip`)
    - **Resource Packs / Packs de Textures** (`.zip`)
    - **Datapacks** (`.zip`)
    - **Modpacks complets** (`.mrpack` Modrinth & archives CurseForge avec création automatique d'instance).

- **🧍 Studio Skin 3D Interactif (`skinview3d`)**
  - Prévisualisation 3D temps réel avec animations (Marche, Course, Repos), cape, modèles `Classic (4px)` et `Slim (3px)`, garde-robe locale, import `.png`, récupération par pseudo et envoi direct vers les serveurs officiels Minecraft.

- **🔐 Authentification Microsoft OAuth2 & Comptes Hors-Ligne**
  - Connexion officielle **Microsoft / Xbox Live / Minecraft Services** ainsi que gestion multi-comptes Hors-Ligne (UUID v3 déterministe).

- **🌌 Design Minimaliste & Glassmorphisme Personnalisable**
  - Interface sombre translucide à flou acrylique (`backdrop-filter`) réglable, 5 thèmes lumineux (*Indigo Aether*, *Cyan Glacial*, *Émeraude Pur*, *Violet Cristal*, *Rose Néon*) et console de logs en temps réel.

---

## 🚀 Installation & Développement

### Prérequis
- [Node.js](https://nodejs.org/) 20.19+ (branche 20) ou 22.12+ (22 ou supérieur)
- Windows 10/11 (64-bit), macOS ou Linux

### Cloner et lancer en mode développement
```bash
git clone https://github.com/flobure2008-ui/LuminaMC.git
cd LuminaMC
npm install
npm run dev
```

### Lancer en mode production locale
```bash
npm run build
npm start
```
*(Ou double-cliquez sur `Lancer-LuminaMC.bat` sous Windows).*

---

## 📦 Générer les Installateurs (Windows & Linux)

### Windows (`.exe`)
Pour compiler l'application et générer l'installateur **NSIS (`LuminaMC Setup 1.0.0.exe`)** ainsi que la version **Portable (`LuminaMC-Portable-1.0.0.exe`)** dans le dossier `release/` :

```bash
npm run dist
```
*(Ou double-cliquez sur `Construire-Installateur.bat`).*

### Linux (Debian / Ubuntu, Arch Linux, Fedora, AppImage)
Pour générer les paquets Linux dans `release/` (`.deb`, `.pacman`, `.AppImage`, `.tar.gz`, et `.rpm` si `rpmbuild` est installé) :

```bash
chmod +x Construire-Linux.sh
./Construire-Linux.sh
# ou directement :
npm run dist:linux
```

#### Installer un paquet Linux :
- **Debian / Ubuntu / Linux Mint / Pop!_OS (`.deb`)** :
  ```bash
  sudo apt install ./release/lumina-mc-launcher_1.0.0_amd64.deb
  ```
- **Arch Linux / Manjaro / EndeavourOS / CachyOS (`.pacman` ou `PKGBUILD`)** :
  ```bash
  sudo pacman -U ./release/lumina-mc-launcher-1.0.0.pacman
  # Ou via le PKGBUILD :
  cd packaging/arch && makepkg -si
  ```
- **AppImage (Universel, toutes distributions)** :
  ```bash
  chmod +x ./release/LuminaMC-1.0.0-x86_64.AppImage
  ./release/LuminaMC-1.0.0-x86_64.AppImage
  ```
- **Archive portable (`.tar.gz`)** :
  ```bash
  tar -xzf ./release/lumina-mc-launcher-1.0.0.tar.gz
  ./lumina-mc-launcher-1.0.0/luminamc
  ```
- **Fedora / openSUSE / RHEL (`.rpm` via GitHub Releases / CI)** :
  ```bash
  sudo dnf install ./release/lumina-mc-launcher-1.0.0.x86_64.rpm
  ```

---

## 📁 Structure du Projet

```text
lumina-mc-launcher/
├── assets/                  # Icônes d'application (.ico, .png) pour Electron & NSIS
├── electron/
│   ├── main.cjs             # Processus principal Electron (IPC, Mojang/Adoptium, Modrinth/CurseForge, Auth)
│   └── preload.cjs          # Pont sécurisé ContextBridge (window.lumina)
├── public/
│   ├── icon.svg             # Icône vectorielle haute précision
│   └── icon.png             # Icône PNG transparente 512x512
├── src/
│   ├── components/          # Vues React (Instances, Catalogue, Skin 3D, Comptes, Console, Paramètres)
│   ├── services/bridge.ts   # Service TypeScript d'accès à l'API Electron
│   ├── styles/glass.css     # Système de design Glassmorphisme
│   ├── types/launcher.ts    # Modèles de données TypeScript
│   ├── App.tsx              # Coquille principale de l'application
│   └── main.tsx             # Point d'entrée React
├── .github/workflows/       # CI/CD GitHub Actions (Compilation automatique des installateurs)
└── package.json
```

---

## 📄 Licence

Distribué sous licence **MIT**. Voir le fichier [LICENSE](LICENSE) pour plus d'informations.
