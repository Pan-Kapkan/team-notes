// Google Identity Services sign-in and ID token storage. Implemented in Stage 1.

export function getIdToken() {
  return null;
}

export function isSignedIn() {
  return getIdToken() !== null;
}
