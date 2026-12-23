/**
 * Characters of the team photo on the «Команда» page: THE ONE LIST of them.
 * The dropdown of the Users column `character` is built from it, and listTeam turns a person's
 * cell into the key that the site's photo outlines use (web/js/team-outlines.js).
 *
 * To change the photo or its set of characters:
 *   1. replace web/img/team.jpg and the outlines in web/js/team-outlines.js (keys as below), and
 *      put a square portrait of each character into web/img/characters/<key>.jpg (160 × 160)
 *      and a copy named after its English name in lower case into web/img/characters/by-name/;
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
var CHARACTER_PHOTOS_URL_ = 'https://pan-kapkan.github.io/team-notes/img/characters/by-name/';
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
  var stamp = function () { return names.join('|') + '#' + sheet.getMaxRows() + '#photo4'; };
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
 * too. Its header is plain text; one formula in row 2 fills the column below. The formula has no
 * argument separators at all (they are «,» or «;» depending on the spreadsheet's language, which
 * broke the first two versions): the portrait file is named after the dropdown name in lower case,
 * web/img/characters/by-name/<name>.jpg, so the cell text itself makes the address.
 * Broken copies of the column from those versions (#ERROR! headers) are removed first.
 */
function ensureCharacterPhotos_(sheet, col, rows) {
  var width = sheet.getLastColumn();
  var heads = sheet.getRange(1, 1, 1, width).getDisplayValues()[0];
  var formulas = sheet.getRange(1, 1, 1, width).getFormulas()[0];
  for (var i = width; i > col; i--) {
    var h = String(heads[i - 1]).trim();
    if (h === CHARACTER_PHOTO_HEADER_ || h.charAt(0) === '#' || formulas[i - 1].indexOf('img/characters') !== -1) {
      sheet.deleteColumn(i);
    }
  }
  sheet.insertColumnAfter(col);
  var photoCol = col + 1;
  sheet.getRange(1, photoCol, sheet.getMaxRows(), 1).clearDataValidations().clearContent();
  sheet.getRange(1, photoCol).setValue(CHARACTER_PHOTO_HEADER_).setFontWeight('bold');
  if (sheet.getMaxRows() > 1) {
    var letter = sheet.getRange(1, col).getA1Notation().replace(/\d+$/, '');
    sheet.getRange(2, photoCol).setFormula(characterPhotoFormula_(letter));
  }
  sheet.setColumnWidth(photoCol, 56);
  if (rows > 0) sheet.setRowHeights(2, rows, 52);
  headersMemo_ = {};
  rowsMemo_ = {};
}

/** Row 2 formula of character_photo for the `character` column letter (no separators inside). */
function characterPhotoFormula_(letter) {
  return '=ARRAYFORMULA(IFERROR(IMAGE("' + CHARACTER_PHOTOS_URL_ + '" & ENCODEURL(LOWER(TRIM(' +
    letter + '2:' + letter + '))) & ".jpg")))';
}

/**
 * TEMPORARY, until the character_photo column is confirmed working: after each «Команда» opening
 * writes what the Users sheet shows to the spreadsheet «Team Notes — character diag» (created
 * once, owned by the script owner). Only the column names right of `character`, their formulas,
 * the photo cell of row 2 and the error go there, never people's data. Never throws.
 */
function writeCharacterDiag_(error) {
  try {
    var props = PropertiesService.getScriptProperties();
    var out = [['time', new Date().toISOString()], ['error', error || '']];
    try {
      out.push(['locale', getSpreadsheet_().getSpreadsheetLocale()]);
      headersMemo_ = {};
      var sheet = getSheet_('Users');
      var width = sheet.getLastColumn();
      var heads = sheet.getRange(1, 1, 1, width).getDisplayValues()[0];
      var col = heads.indexOf('character') + 1;
      out.push(['columns', width + ' of ' + sheet.getMaxColumns() + ', character at ' + col]);
      out.push(['stamp', props.getProperty('CHARACTER_LIST') || '']);
      for (var c = Math.max(col, 1); c <= width; c++) {
        var r1 = sheet.getRange(1, c), r2 = sheet.getRange(2, c);
        out.push(['col ' + c + ' row1', heads[c - 1] + ' | ' + r1.getFormula()]);
        if (c > col) {
          out.push(['col ' + c + ' row2', r2.getDisplayValue() + ' | ' + r2.getFormula() +
            ' | validation: ' + !!r2.getDataValidation()]);
        }
      }
    } catch (readErr) {
      out.push(['read error', String(readErr && readErr.stack || readErr)]);
    }
    var id = props.getProperty('CHARACTER_DIAG_ID');
    var file = null;
    try { file = id ? SpreadsheetApp.openById(id) : null; } catch (e) { file = null; }
    if (!file) {
      file = SpreadsheetApp.create('Team Notes — character diag');
      props.setProperty('CHARACTER_DIAG_ID', file.getId());
    }
    var diag = file.getSheets()[0];
    diag.clear();
    out = out.map(function (r) { return [r[0], "'" + String(r[1]).slice(0, 45000)]; });
    diag.getRange(1, 1, out.length, 2).setValues(out);
  } catch (ignored) {
    // diagnostics must never break the team page
  }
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
