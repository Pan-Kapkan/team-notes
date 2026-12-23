/**
 * Characters of the team photo on the «Команда» page: THE ONE LIST of them.
 * The dropdown of the Users column `character` is built from it, and listTeam turns a person's
 * cell into the key that the site's photo outlines use (web/js/team-outlines.js).
 *
 * To change the photo or its set of characters:
 *   1. replace web/img/team.jpg and the outlines in web/js/team-outlines.js (keys as below);
 *   2. edit this list (key, English name for the dropdown, other names still recognized);
 *   3. deploy. The dropdown updates itself on the next opening of «Команда».
 * A person whose character is not in the list (or not on the new photo) is simply not on the
 * photo; nothing breaks.
 */
var CHARACTERS_ = [
  { key: 'bird', name: 'Big Bird', aliases: ['Великий Птах', 'Птах', 'Bird'] },
  { key: 'animal', name: 'Animal', aliases: ['Енімал'] },
  { key: 'piggy', name: 'Miss Piggy', aliases: ['Міс Піггі', 'Піггі', 'Piggy'] },
  { key: 'grover', name: 'Grover', aliases: ['Гровер'] },
  { key: 'pepe', name: 'Pepe the King Prawn', aliases: ['Пепе', 'Pepe'] },
  { key: 'oscar', name: 'Oscar the Grouch', aliases: ['Оскар', 'Oscar'] },
  { key: 'elmo', name: 'Elmo', aliases: ['Елмо'] },
  { key: 'zoe', name: 'Zoe', aliases: ['Зої'] },
  { key: 'kermit', name: 'Kermit the Frog', aliases: ['Жабеня Керміт', 'Керміт', 'Kermit'] },
  { key: 'mouse', name: 'Tutter', aliases: ['Таттер', 'Mouse'] },
  { key: 'rizzo', name: 'Rizzo the Rat', aliases: ['Ріццо', 'Rizzo'] }
];
var characterIndex_ = null;

function characterWord_(text) {
  return String(text || '').toLowerCase().replace(/[^0-9a-zа-яіїєґё]/g, '');
}

/**
 * The photo key ('bird', 'kermit'…) of a Users row, or ''. The cell may hold the English name
 * from the dropdown, an older Ukrainian name, or «Українська (English)», in any case and spacing.
 */
function characterKey_(row) {
  var header = Object.keys(row).filter(function (k) { return String(k).trim().toLowerCase() === 'character'; })[0];
  var text = header ? cellText_(row[header]).trim() : '';
  if (!text) return '';
  if (!characterIndex_) {
    characterIndex_ = {};
    CHARACTERS_.forEach(function (c) {
      [c.key, c.name].concat(c.aliases).forEach(function (name) { characterIndex_[characterWord_(name)] = c.key; });
    });
  }
  // The whole text, or its part before the brackets, or the part inside them.
  var parts = [text].concat(text.split(/[()]/));
  for (var i = 0; i < parts.length; i++) {
    var key = characterIndex_[characterWord_(parts[i])];
    if (key) return key;
  }
  return '';
}

/**
 * Makes sure Users has the `character` column with a dropdown of the English names (down the
 * whole sheet, so new rows have it too). Runs once per version of the list: the version is kept
 * in the script properties, so a changed list or a larger sheet sets the dropdown again.
 * Never changes what the cells hold.
 */
function ensureCharacterColumn_() {
  var names = CHARACTERS_.map(function (c) { return c.name; });
  var props = PropertiesService.getScriptProperties();
  var sheet = getSheet_('Users');
  var version = names.join('|') + '#' + sheet.getMaxRows() + '#tidy1';
  if (props.getProperty('CHARACTER_LIST') === version && getHeaders_('Users').indexOf('character') !== -1) return;
  withLock_(function () {
    ensureColumns_('Users');
    var col = getHeaders_('Users').indexOf('character') + 1;
    var rows = sheet.getMaxRows() - 1;
    if (col < 1 || rows < 1) return;
    var rule = SpreadsheetApp.newDataValidation()
      .requireValueInList(names, true)
      .setAllowInvalid(true) // older names typed by hand stay and still work
      .setHelpText('Персонаж людини на фото команди')
      .build();
    sheet.getRange(2, col, rows, 1).setDataValidation(rule);
    tidyColumns_();
  });
  props.setProperty('CHARACTER_LIST', version);
}

/**
 * Removes the empty columns right of the last filled column on every sheet of the database, so
 * the sheets look tidy. Only columns with nothing in them at all go: a column with a header or any
 * value stays, used by the site or not. ensureColumns_ adds columns again when a new one is needed.
 * Call inside withLock_.
 */
function tidyColumns_() {
  getSpreadsheet_().getSheets().forEach(function (sheet) {
    var last = Math.max(sheet.getLastColumn(), 1);
    var max = sheet.getMaxColumns();
    if (max > last) sheet.deleteColumns(last + 1, max - last);
  });
  headersMemo_ = {};
  rowsMemo_ = {};
}
