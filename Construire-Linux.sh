#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "========================================================"
echo "  Construction des paquets Linux LuminaMC"
echo "  (.AppImage, .deb Debian/Ubuntu, .pacman Arch, .tar.gz)"
echo "========================================================"

if [ ! -d "node_modules" ]; then
  echo "[1/3] Installation des dépendances npm..."
  npm install
else
  echo "[1/3] Dépendances déjà présentes."
fi

echo "[2/3] Compilation du frontend Vite/React..."
npm run build

TARGETS="AppImage deb tar.gz"
if command -v bsdtar >/dev/null 2>&1; then
  TARGETS="$TARGETS pacman"
else
  echo "(Note: bsdtar absent [libarchive-tools] — cible .pacman ignorée)"
fi

if command -v rpmbuild >/dev/null 2>&1; then
  TARGETS="$TARGETS rpm"
else
  echo "(Note: rpmbuild absent — cible .rpm ignorée)"
fi

echo "[3/3] Empaquetage Linux ($TARGETS) avec electron-builder..."
npx electron-builder --linux $TARGETS

echo ""
echo "Terminé ! Les paquets Linux se trouvent dans le dossier release/ :"
ls -lh release/*.AppImage release/*.deb release/*.pacman release/*.rpm release/*.tar.gz 2>/dev/null || true
