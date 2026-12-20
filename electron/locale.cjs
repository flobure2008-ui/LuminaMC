const dialogs = require('./dialogs.json');
const normalizeLanguage = value => typeof value === 'string' && Object.hasOwn(dialogs, value) ? value : 'fr';

let language = 'fr';
function setLauncherLanguage(next) {
  language = normalizeLanguage(next);
}

function label(value) {
  if (language === 'fr' || typeof value !== 'string') return value;
  const labels = dialogs[language];
  if (Object.hasOwn(labels, value)) return labels[value];
  if (value.startsWith('Importer dans ')) {
    return labels['Importer dans {0}'].replace('{0}', () => value.slice('Importer dans '.length));
  }
  return value;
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

module.exports = { normalizeLanguage, localizeDialog, setLauncherLanguage };
