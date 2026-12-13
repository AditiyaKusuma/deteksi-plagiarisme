'use strict';

let cachedApp = null;

function getApp() {
  if (cachedApp) return cachedApp;
  const { createApp } = require('../backend/app');
  const { app } = createApp();
  cachedApp = app;
  return cachedApp;
}

module.exports = (req, res) => {
  try {
    const app = getApp();
    return app(req, res);
  } catch (err) {
    console.error('[vercel] Gagal menginisialisasi backend:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({
        status: 'error',
        message: 'Layanan backend sedang tidak tersedia. Silakan coba lagi beberapa saat lagi.',
      }));
    }
    return undefined;
  }
};
