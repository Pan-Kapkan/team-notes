/**
 * ID token verification and user lookup. Implemented in Stage 1.
 *
 * Plan (see CLAUDE.md, "Безпека"):
 *  1. tokeninfo via UrlFetchApp; check aud === CLIENT_ID, email_verified === "true", exp in future.
 *  2. Cache the result in CacheService (key = token hash, <= 5 min, never past exp).
 *  3. The user must be in Users with active = TRUE, otherwise FORBIDDEN.
 */

/**
 * Returns the verified, active user { email, name, role } for the token.
 * Stage 0 stub: always rejects, so no action can run without real auth.
 */
function authenticate_(idToken) {
  throw apiError_('UNAUTHENTICATED', 'Sign-in is not implemented yet');
}
