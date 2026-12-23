/**
 * Characters of the team photo on the «Команда» page: THE ONE LIST of them.
 *
 * Who is which character lives in the sheet Characters (photo | name | nick | email), which the
 * owner fills in by hand: the site puts a person on the photo when their email is in the row of
 * a character. The script creates that sheet once, with a portrait (an image inside the cell,
 * no formula) and the English name of every character below; nick and email stay for the owner.
 * After that it never changes the sheet, so the owner's own pictures, nicks and emails stay.
 *
 * To change the photo or its set of characters:
 *   1. replace web/img/team.jpg and the outlines in web/js/team-outlines.js (keys as below), and
 *      put a square portrait of each character into web/img/characters/<key>.jpg (160 × 160);
 *   2. edit this list (key, English name, other names still recognized) and the rows of the
 *      sheet Characters (or raise CHARACTER_SETUP_ to have new characters added below).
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

var CHARACTER_SHEET_ = 'Characters';
// Raise to run the one-time setup again: missing characters are added, existing rows stay.
var CHARACTER_SETUP_ = 'sheet1';
var CHARACTER_PORTRAITS_URL_ = 'https://pan-kapkan.github.io/team-notes/img/characters/';
var USERS_ROW_HEIGHT_ = 21; // the Sheets default

function characterWord_(text) {
  return String(text || '').toLowerCase().replace(/[^0-9a-zа-яіїєґё]/g, '');
}

/**
 * The photo key ('bird', 'kermit'…) of a character name, or ''. The English name, an older
 * Ukrainian name or «Українська (English)», in any case and spacing.
 */
function characterKeyOf_(value) {
  var text = cellText_(value).trim();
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

var characterByEmailMemo_ = null;

/** email → photo key, from the sheet Characters (the first row of a character wins). */
function characterByEmail_() {
  if (characterByEmailMemo_) return characterByEmailMemo_;
  var map = {};
  var taken = {};
  if (findSheet_(CHARACTER_SHEET_)) {
    readColumns_(CHARACTER_SHEET_, ['name', 'email']).forEach(function (row) {
      var key = characterKeyOf_(row.name);
      var email = normalizeEmail_(cellText_(row.email));
      if (!key || !email || taken[key] || map[email]) return;
      taken[key] = true;
      map[email] = key;
    });
  }
  characterByEmailMemo_ = map;
  return map;
}

/**
 * Once (per CHARACTER_SETUP_): creates the sheet Characters with a portrait and the name of every
 * character, moves any character already picked in Users into it (as that person's email), and
 * returns Users to how it was before: no `character` / `character_photo` columns (nor the broken
 * #ERROR! copies of the latter), no dropdown, rows of the normal height. Nothing else in Users
 * changes. If a portrait can't be put in, it throws after doing the rest, and the next opening of
 * «Команда» tries the missing portraits again.
 */
function ensureCharacterSheet_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('CHARACTER_SETUP') === CHARACTER_SETUP_ && findSheet_(CHARACTER_SHEET_)) return;
  var failed = [];
  withLock_(function () {
    var picked = usersCharacters_();
    var sheet = ensureSheet_(CHARACTER_SHEET_);
    var headers = getHeaders_(CHARACTER_SHEET_);
    var nameCol = headers.indexOf('name') + 1;
    var emailCol = headers.indexOf('email') + 1;
    var photoCol = headers.indexOf('photo') + 1;
    sheet.setColumnWidth(photoCol, 56);
    var have = {};
    var rows = sheet.getLastRow() - 1;
    if (rows > 0) {
      var names = sheet.getRange(2, nameCol, rows, 1).getValues();
      var emails = sheet.getRange(2, emailCol, rows, 1).getValues();
      names.forEach(function (r, i) {
        var key = characterKeyOf_(r[0]);
        if (!key) return;
        have[key] = true;
        // A pick from Users fills an empty email only; the owner's email always stays.
        if (picked[key] && !cellText_(emails[i][0]).trim()) sheet.getRange(i + 2, emailCol).setValue(picked[key]);
      });
    }
    CHARACTERS_.forEach(function (c) {
      if (have[c.key]) return;
      var row = sheet.getLastRow() + 1;
      if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 1);
      sheet.getRange(row, nameCol).setValue(c.name);
      if (picked[c.key]) sheet.getRange(row, emailCol).setValue(picked[c.key]);
      sheet.setRowHeight(row, 52);
    });
    // Portraits go into the empty photo cells of known characters (during the setup only).
    rows = sheet.getLastRow() - 1;
    var cells = sheet.getRange(2, 1, rows, Math.max(nameCol, photoCol)).getValues();
    cells.forEach(function (r, i) {
      var key = characterKeyOf_(r[nameCol - 1]);
      if (!key || r[photoCol - 1] !== '') return;
      var name = CHARACTERS_.filter(function (c) { return c.key === key; })[0].name;
      try {
        sheet.getRange(i + 2, photoCol).setValue(SpreadsheetApp.newCellImage()
          .setSourceUrl(CHARACTER_PORTRAITS_URL_ + key + '.jpg').setAltTextTitle(name).build());
      } catch (err) {
        failed.push(key + ': ' + (err && err.message || err));
      }
    });
    removeUsersCharacterColumns_();
    tidySheets_();
  });
  characterByEmailMemo_ = null;
  props.deleteProperty('CHARACTER_LIST'); // the stamp of the old Users dropdown
  if (failed.length) throw new Error('Portraits not added: ' + failed.join('; '));
  props.setProperty('CHARACTER_SETUP', CHARACTER_SETUP_);
}

/** Characters picked in the old Users column `character`, if it is still there: { key: email }. */
function usersCharacters_() {
  var sheet = getSheet_('Users');
  var heads = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0]
    .map(function (h) { return String(h).trim().toLowerCase(); });
  var charCol = heads.indexOf('character') + 1;
  var emailCol = heads.indexOf('email') + 1;
  var rows = sheet.getLastRow() - 1;
  var picked = {};
  if (!charCol || !emailCol || rows < 1) return picked;
  var chars = sheet.getRange(2, charCol, rows, 1).getValues();
  var emails = sheet.getRange(2, emailCol, rows, 1).getValues();
  chars.forEach(function (r, i) {
    var key = characterKeyOf_(r[0]);
    var email = normalizeEmail_(cellText_(emails[i][0]));
    if (key && email && !picked[key]) picked[key] = email;
  });
  return picked;
}

/** Users back to its earlier shape (see ensureCharacterSheet_). Call inside withLock_. */
function removeUsersCharacterColumns_() {
  var sheet = getSheet_('Users');
  var width = sheet.getLastColumn();
  var heads = sheet.getRange(1, 1, 1, width).getDisplayValues()[0];
  var formulas = sheet.getRange(1, 1, 1, width).getFormulas()[0];
  var charCol = 0;
  heads.forEach(function (h, i) { if (String(h).trim().toLowerCase() === 'character') charCol = i + 1; });
  for (var c = width; c >= 1; c--) {
    var h = String(heads[c - 1]).trim();
    if (c === charCol || h === 'character_photo' || formulas[c - 1].indexOf('img/characters') !== -1 ||
      (charCol && c > charCol && h.charAt(0) === '#')) {
      sheet.deleteColumn(c);
    }
  }
  if (sheet.getMaxRows() > 1) sheet.setRowHeights(2, sheet.getMaxRows() - 1, USERS_ROW_HEIGHT_);
  headersMemo_ = {};
  rowsMemo_ = {};
}

/**
 * TEMPORARY, until the sheet Characters is confirmed in the live spreadsheet: after each opening
 * of «Команда» writes to the spreadsheet «Team Notes — character diag» (created once, owned by
 * the script owner) the error, the column names of Users, and for Characters its column names
 * and per row the name, whether the photo cell holds an image and whether nick and email are
 * filled (yes/no only: no emails, no other people's data). Never throws.
 */
function writeCharacterDiag_(error) {
  try {
    var props = PropertiesService.getScriptProperties();
    var out = [['time', new Date().toISOString()], ['error', error || ''],
      ['setup', props.getProperty('CHARACTER_SETUP') || '']];
    try {
      headersMemo_ = {};
      var users = getSheet_('Users');
      out.push(['Users columns', users.getRange(1, 1, 1, users.getLastColumn()).getDisplayValues()[0].join(' | ')]);
      out.push(['Users size', users.getLastColumn() + ' of ' + users.getMaxColumns() + ' columns, row 2 height ' +
        users.getRowHeight(2)]);
      var sheet = findSheet_(CHARACTER_SHEET_);
      if (!sheet) {
        out.push(['Characters', 'missing']);
      } else {
        var width = sheet.getLastColumn();
        var heads = sheet.getRange(1, 1, 1, width).getDisplayValues()[0];
        out.push(['Characters columns', heads.join(' | ')]);
        var rows = sheet.getLastRow() - 1;
        if (rows > 0) {
          var values = sheet.getRange(2, 1, rows, width).getValues();
          values.forEach(function (r, i) {
            var cell = {};
            heads.forEach(function (h, c) { cell[h] = r[c]; });
            var photo = cell.photo;
            var isImage = !!(photo && photo.valueType === SpreadsheetApp.ValueType.IMAGE);
            out.push(['Characters row ' + (i + 2), cellText_(cell.name) + ' | image: ' + isImage +
              ' | nick: ' + (cellText_(cell.nick).trim() ? 'yes' : 'no') +
              ' | email: ' + (cellText_(cell.email).trim() ? 'yes' : 'no') + ' | height ' + sheet.getRowHeight(i + 2)]);
          });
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

// Empty rows kept under the data: in Users for people added by hand; elsewhere the site adds
// rows itself (appendRow_), one spare row is enough.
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
