const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const languages = require('../src/languages.ts');
const { english } = require('../src/messages.en.ts');
const dialogs = require('../electron/dialogs.json');
const { normalizeLanguage } = require('../electron/locale.cjs');

test('language catalog is unique and covers the official EU languages', () => {
  assert.equal(new Set(languages.languageCodes).size, languages.languageCodes.length);
  for (const code of 'bg hr cs da nl en et fi fr de el hu ga it lv lt mt pl pt ro sk sl es sv'.split(' ')) {
    assert.ok(languages.isLanguage(code), code);
  }
  assert.equal(languages.normalizeLanguage('../../invalid'), 'fr');
  assert.equal(languages.isRtlLanguage('ar'), true);
});

test('all packs preserve message keys, placeholders and native dialog translations', () => {
  const placeholders = text => (text.match(/\{\d+\}/g) || []).sort();
  assert.deepEqual(Object.keys(dialogs).sort(), [...languages.languageCodes].sort());
  for (const code of languages.languageCodes) {
    assert.equal(normalizeLanguage(code), code);
    if (code === 'fr') continue;
    const pack = code === 'en' ? english : require('../src/locales/' + code + '.json');
    assert.deepEqual(Object.keys(pack).sort(), Object.keys(english).sort(), code);
    for (const [source, translated] of Object.entries(pack)) {
      assert.ok(translated.trim(), code + ': ' + source);
      assert.deepEqual(placeholders(translated), placeholders(source), code + ': ' + source);
    }
    for (const key of Object.keys(dialogs.en)) assert.equal(dialogs[code][key], pack[key], code + ': ' + key);
  }
});

test('static translation calls have a catalog entry', () => {
  for (const file of fs.readdirSync('src', { recursive: true }).filter(name => /\.tsx?$/.test(name))) {
    const ast = ts.createSourceFile(file, fs.readFileSync('src/' + file, 'utf8'), ts.ScriptTarget.Latest);
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'tr') {
        const arg = node.arguments[0];
        if (arg && ts.isStringLiteralLike(arg)) assert.ok(Object.hasOwn(english, arg.text), file + ': ' + arg.text);
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
  }
});

test('every language has a bundled 40px PNG flag', () => {
  const { regions, icons } = require('../src/flags.json');
  for (const code of languages.languageCodes) {
    const uri = icons[regions[code]];
    assert.match(uri, /^data:image\/png;base64,/, code);
    const png = Buffer.from(uri.split(',')[1], 'base64');
    assert.equal(png.readUInt32BE(0), 0x89504e47, code);
    assert.equal(png.readUInt32BE(16), 40, code);
  }
});

test('preserves literal filenames, file extensions, Java switches and hold durations', () => {
  const digits = text => Array.from(text.normalize('NFKC')).filter(ch => /\p{Nd}/u.test(ch));
  for (const code of languages.languageCodes) {
    const pack = code === 'fr' ? Object.fromEntries(Object.keys(english).map(k => [k, k]))
      : code === 'en' ? english : require('../src/locales/' + code + '.json');
    for (const [key, value] of Object.entries(pack)) {
      for (const token of english[key].match(/\.mrpack|\.jar|\.zip|\.minecraft|javaw?\.exe|-Xms|-Xmx|SHA-256|OAuth2/gi) || []) {
        assert.ok(value.toLowerCase().includes(token.toLowerCase()), code + ': ' + key);
        assert.ok(!value.includes('.' + token), code + ': ' + key);
      }
    }
    for (const key of ['Maintenir 3 secondes pour supprimer l’instance', 'Maintenir 5 secondes']) {
      const expected = key.match(/\d/)[0];
      const localized = new Intl.NumberFormat(code).format(Number(expected));
      assert.ok([expected, localized].includes(digits(pack[key]).join('')), code + ': ' + key);
    }
  }
});
