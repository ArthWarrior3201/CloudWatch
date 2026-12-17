// CloudWatch settings for these pages. The only thing here is the PUBLIC address of the CloudWatch
// API server: never put keys, tokens or passwords in this file (it's published on GitHub Pages).
//   ''                               -> the API is on the same site as these pages (npm start)
//   'https://cw.example.com'         -> the pages are on GitHub Pages, the API runs there
window.CLOUDWATCH = Object.freeze({
  API_BASE: '',
});
