/**
 * Entry points of the Team Notes web app.
 *
 * doGet  — health check only, no auth: { ok: true, service: "team-notes" }.
 * doPost — single JSON API endpoint. Body is JSON sent as text/plain:
 *          { action, session | idToken, payload } -> { ok, data, ms } | { ok: false, error, ms }.
 *          ms = time spent inside the script (the rest of the wait is Google's own overhead).
 */

var SERVICE_NAME = 'team-notes';

/**
 * Action table: name -> handler(user, payload).
 * Handlers are added stage by stage (Stage 1: me; Stage 2: notes; Stage 3: messages).
 * Every handler receives an already verified, active user (see Auth.gs).
 * Built inside a function so handlers from other files are defined by the time it runs.
 */
function getActions_() {
  return {
    signIn: actionSignIn_,
    signOut: actionSignOut_,
    bootstrap: actionBootstrap_,
    me: actionMe_,
    listMyNotes: actionListMyNotes_,
    listPublicNotes: actionListPublicNotes_,
    saveNote: actionSaveNote_,
    deleteNote: actionDeleteNote_,
    setNotePinned: actionSetNotePinned_,
    reorderNotes: actionReorderNotes_,
    moveNote: actionMoveNote_,
    setNoteDeadline: actionSetNoteDeadline_,
    setNoteColor: actionSetNoteColor_,
    listFolders: actionListFolders_,
    saveFolder: actionSaveFolder_,
    deleteFolder: actionDeleteFolder_,
    reorderFolders: actionReorderFolders_,
    setGeneralFolderName: actionSetGeneralFolderName_,
    listNoteVersions: actionListNoteVersions_,
    listTeam: actionListTeam_,
    getProfile: actionGetProfile_,
    prefetchTeam: actionPrefetchTeam_,
    updateProfile: actionUpdateProfile_,
    savePalettes: actionSavePalettes_,
    saveView: actionSaveView_,
    listMarks: actionListMarks_,
    saveMark: actionSaveMark_,
    moveMark: actionMoveMark_,
    deleteMark: actionDeleteMark_,
    restoreMark: actionRestoreMark_,
    listScores: actionListScores_,
    submitScore: actionSubmitScore_,
    sendFeedback: actionSendFeedback_,
    listFeedback: actionListFeedback_,
    setFeedbackStatus: actionSetFeedbackStatus_,
    getFeedbackFile: actionGetFeedbackFile_,
    deleteFeedback: actionDeleteFeedback_
  };
}

function doGet() {
  return jsonResponse_({ ok: true, service: SERVICE_NAME });
}

function doPost(e) {
  var started = Date.now();
  try {
    var request = parseRequest_(e);
    var actions = getActions_();
    var handler = Object.prototype.hasOwnProperty.call(actions, request.action)
      ? actions[request.action]
      : null;
    if (!handler) {
      throw apiError_('VALIDATION', 'Unknown action: ' + request.action);
    }
    // Every action starts with token + user verification. No exceptions.
    var user = authenticate_(request);
    var payload = request.payload && typeof request.payload === 'object' ? request.payload : {};
    var data = handler(user, payload);
    return jsonResponse_({ ok: true, data: data === undefined ? null : data, ms: Date.now() - started });
  } catch (err) {
    return jsonResponse_({ ok: false, error: toErrorBody_(err), ms: Date.now() - started });
  }
}

function parseRequest_(e) {
  var raw = e && e.postData && e.postData.contents;
  if (!raw) throw apiError_('VALIDATION', 'Empty request body');
  var body;
  try {
    body = JSON.parse(raw);
  } catch (parseErr) {
    throw apiError_('VALIDATION', 'Body must be valid JSON');
  }
  if (!body || typeof body.action !== 'string' || !body.action) {
    throw apiError_('VALIDATION', 'Missing action');
  }
  return body;
}

/** Creates an error that is returned to the client with the given code. */
function apiError_(code, message) {
  var err = new Error(message);
  err.apiCode = code;
  return err;
}

function toErrorBody_(err) {
  if (err && err.apiCode) {
    return { code: err.apiCode, message: err.message };
  }
  console.error(err && err.stack ? err.stack : err);
  return { code: 'INTERNAL', message: 'Internal error' };
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
