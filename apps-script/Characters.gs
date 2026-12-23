/**
 * Characters of the team photo on the «Команда» page: THE ONE LIST of them.
 * The dropdown of the Users column `character` is built from it, and listTeam turns a person's
 * cell into the key that the site's photo outlines use (web/js/team-outlines.js).
 *
 * To change the photo or its set of characters:
 *   1. replace web/img/team.jpg and the outlines in web/js/team-outlines.js (keys as below), and
 *      put a square portrait of each character into web/img/characters/<key>.jpg (160 × 160);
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

// The site serves the portraits shown next to the dropdown (column character_photo).
var CHARACTER_PHOTOS_URL_ = 'https://pan-kapkan.github.io/team-notes/img/characters/';
var CHARACTER_PHOTO_HEADER_ = 'character_photo';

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
  var stamp = function () { return names.join('|') + '#' + sheet.getMaxRows() + '#photo2'; };
  var headers = getHeaders_('Users');
  if (props.getProperty('CHARACTER_LIST') === stamp() && headers.indexOf('character') !== -1 &&
      headers.indexOf(CHARACTER_PHOTO_HEADER_) !== -1) return;
  withLock_(function () {
    tidySheets_();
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
    ensureCharacterPhotos_(sheet, col, rows);
  });
  props.setProperty('CHARACTER_LIST', stamp());
}

/**
 * The column right of `character` shows the chosen character's portrait in every row, new rows
 * too: one formula in its header cell fills the whole column (nothing is written into the rows).
 * The lookup table in the formula is built from CHARACTERS_, so it follows the list.
 */
function ensureCharacterPhotos_(sheet, col, rows) {
  // The column is found by its header or by its formula: an older broken formula shows #ERROR!.
  var formulas = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getFormulas()[0];
  var photoCol = getHeaders_('Users').indexOf(CHARACTER_PHOTO_HEADER_) + 1;
  formulas.forEach(function (f, i) { if (!photoCol && f.indexOf(CHARACTER_PHOTOS_URL_) !== -1) photoCol = i + 1; });
  // Extra copies of a broken column (it could be added again on every opening) go away.
  for (var i = formulas.length; i >= 1; i--) {
    if (i !== photoCol && formulas[i - 1].indexOf(CHARACTER_PHOTOS_URL_) !== -1) {
      sheet.deleteColumn(i);
      if (i < photoCol) photoCol--;
    }
  }
  if (photoCol < 1) {
    sheet.insertColumnAfter(col);
    photoCol = col + 1;
  }
  var all = sheet.getRange(1, photoCol, sheet.getMaxRows(), 1);
  all.clearDataValidations(); // a new column copies the dropdown of `character`
  if (sheet.getMaxRows() > 1) sheet.getRange(2, photoCol, sheet.getMaxRows() - 1, 1).clearContent();
  sheet.getRange(1, photoCol).setFormula(characterPhotoFormula_(sheet.getRange(1, col).getA1Notation().replace(/\d+$/, '')))
    .setFontWeight('bold');
  sheet.setColumnWidth(photoCol, 56);
  if (rows > 0) sheet.setRowHeights(2, rows, 52);
  headersMemo_ = {};
  rowsMemo_ = {};
}

/**
 * The header formula of character_photo for the `character` column letter. No inline arrays
 * ({…}): their separators depend on the spreadsheet's language and broke the first version.
 * Row 1 gets the header text; a row with a known character gets its portrait, others stay empty.
 */
function characterPhotoFormula_(letter) {
  var range = letter + '1:' + letter;
  var text = 'LOWER(TRIM(' + range + '))';
  var esc = function (n) { return characterWord_(n) ? n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : ''; };
  var key = 'NA()';
  CHARACTERS_.slice().reverse().forEach(function (c) {
    var names = [c.name, c.key].concat(c.aliases).map(esc).filter(Boolean).join('|');
    // The whole cell, or «name (other name)» on either side of the brackets.
    var pattern = '^(' + names + ')$|^(' + names + ') *\\(|\\( *(' + names + ') *\\)$';
    key = 'IF(REGEXMATCH(' + text + ', "' + pattern + '"), "' + c.key + '", ' + key + ')';
  });
  return '=ARRAYFORMULA(IF(ROW(' + range + ') = 1, "' + CHARACTER_PHOTO_HEADER_ + '", IF(LEN(' + range + '), ' +
    'IFERROR(IMAGE("' + CHARACTER_PHOTOS_URL_ + '" & ' + key + ' & ".jpg", 1), ""), "")))';
}

// Empty rows kept under the data: in Users for people added by hand (the dropdown is already
// there); elsewhere the site adds rows itself (appendRow_), one spare row is enough.
var SPARE_ROWS_ = { Users: 20 };

/**
 * Tidies every sheet of the database: removes the columns right of the last filled column and the
 * rows under the last filled row, leaving SPARE_ROWS_ empty rows. Only cells with nothing in them
 * at all go: a column with a header, a row with any value (deleted notes too) stays.
 * New rows and columns appear again by themselves when they are needed (appendRow_, ensureColumns_).
 * Call inside withLock_.
 */
function tidySheets_() {
  getSpreadsheet_().getSheets().forEach(function (sheet) {
    var lastCol = Math.max(sheet.getLastColumn(), 1);
    var maxCol = sheet.getMaxColumns();
    if (maxCol > lastCol) sheet.deleteColumns(lastCol + 1, maxCol - lastCol);
    var keep = Math.max(sheet.getLastRow(), sheet.getFrozenRows(), 1) + (SPARE_ROWS_[sheet.getName()] || 1);
    var maxRow = sheet.getMaxRows();
    if (maxRow > keep) sheet.deleteRows(keep + 1, maxRow - keep);
  });
  headersMemo_ = {};
  rowsMemo_ = {};
}
