/**
 * Game records: one row per game and player with their best score.
 * Actions: listScores {game}, submitScore {game, score}. Scores are whole numbers.
 */

var GAMES = ['bucket'];
var SCORE_MAX = 100000000;
var SCORES_TOP = 10;

function validateGame_(payload) {
  var game = payload && typeof payload.game === 'string' ? payload.game : '';
  if (GAMES.indexOf(game) === -1) throw apiError_('VALIDATION', 'Unknown game');
  return game;
}

/** Action `listScores`: the top players of a game and the caller's own best. */
function actionListScores_(user, payload) {
  return scoreBoard_(validateGame_(payload), user, readRowsIfAny_('Scores'));
}

/**
 * Action `submitScore`: records a finished game. Only the player's best result is kept.
 * Returns the board like listScores, plus `record: true` when this game beat the player's best.
 */
function actionSubmitScore_(user, payload) {
  var game = validateGame_(payload);
  var score = Number(payload.score);
  if (typeof payload.score !== 'number' || !isFinite(score) || score < 0 || score > SCORE_MAX) {
    throw apiError_('VALIDATION', 'Invalid score');
  }
  score = Math.floor(score);
  return withLock_(function () {
    ensureSheet_('Scores');
    var rows = readRows_('Scores');
    var mine = null;
    rows.forEach(function (row) {
      if (cellText_(row.game) === game && normalizeEmail_(row.email) === user.email) mine = row;
    });
    var record = false;
    if (!mine) {
      appendRow_('Scores', { game: game, email: user.email, score: score, created_at: nowIso_() });
      record = score > 0;
      rows = readRows_('Scores');
    } else if (score > Number(cellText_(mine.score)) || cellText_(mine.score) === '') {
      updateRow_('Scores', mine._row, { score: score, created_at: nowIso_() });
      mine.score = score;
      record = true;
    }
    var board = scoreBoard_(game, user, rows);
    board.record = record;
    return board;
  });
}

/** { top: [{name, score, me}], best } — best score per active player, highest first. */
function scoreBoard_(game, user, rows) {
  var names = {};
  activeUsers_().forEach(function (m) { names[m.email] = m.name; });
  var best = {};
  rows.forEach(function (row) {
    if (cellText_(row.game) !== game) return;
    var email = normalizeEmail_(row.email);
    var score = Number(cellText_(row.score));
    if (!names[email] || !isFinite(score)) return;
    if (best[email] === undefined || score > best[email]) best[email] = score;
  });
  var top = Object.keys(best)
    .map(function (email) { return { name: names[email], score: best[email], me: email === user.email }; })
    .sort(function (a, b) { return b.score - a.score || a.name.localeCompare(b.name, 'uk'); })
    .slice(0, SCORES_TOP);
  return { top: top, best: best[user.email] || 0 };
}
