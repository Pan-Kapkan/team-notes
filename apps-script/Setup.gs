/**
 * One-time spreadsheet preparation. Run setupSheets() from the Apps Script editor
 * after setting the SPREADSHEET_ID script property. Safe to run again: existing
 * sheets with correct headers are left untouched, data is never deleted.
 */
function setupSheets() {
  var ss = getSpreadsheet_();
  var report = [];

  Object.keys(SCHEMA).forEach(function (name) {
    var headers = SCHEMA[name];
    var sheet = ss.getSheetByName(name);
    if (!sheet) {
      sheet = ss.insertSheet(name);
      report.push(name + ': created');
    }

    var lastCol = sheet.getLastColumn();
    var current = lastCol > 0
      ? sheet.getRange(1, 1, 1, lastCol).getValues()[0].filter(String)
      : [];

    if (current.length === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
      sheet.setFrozenRows(1);
      report.push(name + ': headers written');
    } else if (current.length < headers.length &&
        current.join('|') === headers.slice(0, current.length).join('|')) {
      // An older sheet: only new columns are missing at the end. Add them, keep the data.
      var added = ensureColumns_(name);
      report.push(name + ': columns added: ' + added.join(', '));
    } else if (current.join('|') !== headers.join('|')) {
      report.push(name + ': WARNING headers differ, left as is. Expected: ' + headers.join(', '));
    } else {
      report.push(name + ': ok');
    }

    headers.forEach(function (h, i) {
      if (TEXT_COLUMNS.indexOf(h) !== -1 && sheet.getMaxRows() > 1) {
        sheet.getRange(2, i + 1, sheet.getMaxRows() - 1, 1).setNumberFormat('@');
      }
    });
  });

  // Remove the default empty first sheet ("Sheet1" / "Аркуш1"), if it is still there.
  ss.getSheets().forEach(function (sheet) {
    var isOurs = Object.prototype.hasOwnProperty.call(SCHEMA, sheet.getName());
    if (!isOurs && sheet.getLastRow() === 0 && sheet.getLastColumn() === 0 && ss.getSheets().length > 1) {
      report.push(sheet.getName() + ': empty default sheet removed');
      ss.deleteSheet(sheet);
    }
  });

  console.log(report.join('\n'));
  return report;
}
