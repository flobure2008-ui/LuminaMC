const { format } = require('node:util');

const en = new Map([
  ['Enregistrer la mise à jour LuminaMC', 'Save the LuminaMC Update'],
  ['Installateur Windows', 'Windows Installer'],
  ['Sélectionner un fichier', 'Select a File'],
  ['Tous les fichiers', 'All Files'],
  ['Sélectionner un dossier', 'Select a Folder'],
  ['Importer un Skin Minecraft (.png)', 'Import a Minecraft Skin (.png)'],
  ['Skin Minecraft PNG', 'Minecraft Skin PNG'],
  ['Choisir le dossier de sauvegarde', 'Choose the Backup Folder'],
  ['Choisir un dossier de sauvegarde LuminaMC', 'Choose a LuminaMC Backup Folder'],
  ['Importer un Modpack (.mrpack)', 'Import a Modpack (.mrpack)'],
  ['Modpack Modrinth (.mrpack)', 'Modrinth Modpack (.mrpack)'],
  ['Choisir java.exe ou javaw.exe', 'Choose java.exe or javaw.exe'],
  ['Fichiers compatibles', 'Compatible Files'],
  ['Mods Minecraft (.jar)', 'Minecraft Mods (.jar)'],
  ['Packs Minecraft (.zip)', 'Minecraft Packs (.zip)'],
  ['Annuler', 'Cancel'],
  ['Enregistrer', 'Save'],
]);

let language = 'fr';
function setLauncherLanguage(next) {
  language = next === 'en' ? 'en' : 'fr';
}

function label(value) {
  if (language === 'fr' || typeof value !== 'string') return value;
  return en.get(value) ?? (value.startsWith('Importer dans ') ? format('Import into %s', value.slice('Importer dans '.length)) : value);
}

function localizeDialog(dialog) {
  const localize = (method) => (...args) => {
    const index = args.length - 1;
    const options = args[index];
    if (options && typeof options === 'object') {
      const replacement = { ...options };
      for (const key of ['title', 'message', 'detail', 'buttonLabel']) {
        if (typeof replacement[key] === 'string') replacement[key] = label(replacement[key]);
      }
      if (Array.isArray(options.filters)) replacement.filters = options.filters.map((filter) => ({ ...filter, name: label(filter.name) }));
      if (Array.isArray(options.buttons)) replacement.buttons = options.buttons.map(label);
      args[index] = replacement;
    }
    return method.apply(dialog, args);
  };
  return new Proxy(dialog, {
    get(target, key) {
      const value = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      return ['showOpenDialog', 'showOpenDialogSync', 'showSaveDialog', 'showSaveDialogSync', 'showMessageBox', 'showMessageBoxSync'].includes(key)
        ? localize(value)
        : value.bind(target);
    },
  });
}

module.exports = { localizeDialog, setLauncherLanguage };
