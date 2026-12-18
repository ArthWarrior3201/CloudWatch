// CloudWatch settings for these pages. The only thing here is the PUBLIC address of the CloudWatch
// API server: never put keys, tokens or passwords in this file (it's published on GitHub Pages).
//   ''                               -> the API is on the same site as these pages (npm start)
//   'https://cw.example.com'         -> the pages are on GitHub Pages, the API runs there
//
// BACKEND: 'server'          -> the CloudWatch API in server/ (API_BASE above)
//          'fastflare-data'  -> no CloudWatch server: everything on the FastFlare VM
//                               (waiting for FastFlare Data; see docs/DATA-CONTRACT.md)
window.CLOUDWATCH = Object.freeze({
  API_BASE: '',
  BACKEND: 'server',
  FASTFLARE_API: 'https://129-225-87-247.sslip.io',
  // FastFlare Data store (only for BACKEND: 'fastflare-data'). The PUBLIC key only (ffp_…), never the secret one.
  DATA_STORE: '',
  DATA_PUBLIC_KEY: '',
});
