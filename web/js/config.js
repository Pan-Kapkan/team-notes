// Public configuration of the site. These values are not secrets.
// API_URL: Web app URL of the Apps Script deployment (docs/SETUP.md, step 5).
// GOOGLE_CLIENT_ID: OAuth client ID (docs/SETUP.md, step 2).
export const CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbyFeQNLYTi2dPNM1mopsoZl8bNbZXs7MkRUQ6FJOdpBufUfYW6P7g8eTewqJAF9btD5/exec',
  GOOGLE_CLIENT_ID: '342141665718-tisgjsgqifngm977j109nur8mq2jqcn3.apps.googleusercontent.com',
};

export function isApiConfigured() {
  return /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(CONFIG.API_URL);
}
