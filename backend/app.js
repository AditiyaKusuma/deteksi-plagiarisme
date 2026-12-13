'use strict';

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const { loadConfig } = require('./config');
const { createDatabase } = require('./db');
const { createTokenService } = require('./utils/security');
const { AppError } = require('./utils/errors');
const { createSecurityHeaders } = require('./middlewares/securityHeaders');
const { createRateLimiter } = require('./middlewares/rateLimit');
const { createAuthMiddleware } = require('./middlewares/auth');
const { createUploadMiddleware } = require('./middlewares/upload');
const { notFoundHandler, createErrorHandler } = require('./middlewares/errorHandler');
const { createExtractorService } = require('./services/extractor');
const { createAiConfigService } = require('./services/aiConfig');
const { createLlmService } = require('./services/llm');
const { createCorpusSimilarityService } = require('./services/corpusSimilarity');
const { createExternalReferencesService } = require('./services/externalReferences');
const { createPaymentService } = require('./services/payment');
const { createApiRouter } = require('./routes');

const JALUR_INTERNAL = [
  /^\/data(\/|$)/i,
  /^\/uploads(\/|$)/i,
  /^\/node_modules(\/|$)/i,
  /^\/backend(\/|$)/i,
  /^\/frontend(\/|$)/i,
  /^\/tests(\/|$)/i,
  /^\/logs(\/|$)/i,
  /^\/docs(\/|$)/i,
  /^\/server\.js$/i,
  /^\/package(-lock)?\.json$/i,
  /^\/\./,
];

const EKSTENSI_ASET = /\.(?:js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|otf|eot|json|txt|pdf|docx?|xlsx?|zip)$/i;

/**
 * Factory aplikasi Express modular. Memungkinkan instansiasi terisolasi untuk
 * produksi (server.js) maupun automated test (tests/*.test.js).
 */
function createApp(configOverrides = {}) {
  const config = loadConfig(configOverrides);
  const db = createDatabase(config);
  const tokenService = createTokenService(config);
  const authMiddleware = createAuthMiddleware({ config, db, tokenService });
  const uploadMiddleware = createUploadMiddleware(config);
  const extractorService = createExtractorService(config);
  const aiConfigService = createAiConfigService({ config, db });
  const llmService = createLlmService({ config, aiConfigService, extractorService });
  const corpusSimilarityService = createCorpusSimilarityService({ db });
  const externalReferencesService = createExternalReferencesService({ config });
  const paymentService = createPaymentService({ config, db, aiConfigService });

  if (process.env.NODE_ENV !== 'test' && config.IS_VERCEL) {
    if (!config.STORAGE_PERSISTENT) {
      console.warn(
        '[startup] PERINGATAN: Berjalan di Vercel tanpa DATABASE_URL (mode ephemeral-tmp). '
        + 'Hubungkan PostgreSQL gratis (Neon/Supabase) melalui DATABASE_URL agar data persisten.',
      );
    }
    if (!config.AUTH_SECRET_DARI_ENV) {
      console.warn(
        '[startup] PERINGATAN: AUTH_SECRET belum disetel di Environment Variables Vercel; '
        + 'sesi pengguna dapat terputus antar-instance.',
      );
    }
  }

  function ambilIpKlien(req) {
    if (config.IS_VERCEL) {
      const vercelFwd = String(req.get?.('x-vercel-forwarded-for') || '').split(',')[0].trim();
      if (vercelFwd) return vercelFwd;
      const fwd = String(req.get?.('x-forwarded-for') || '').split(',')[0].trim();
      if (fwd) return fwd;
      const realIp = String(req.get?.('x-real-ip') || '').trim();
      if (realIp) return realIp;
    }
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }

  const apiLimiter = createRateLimiter({
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    max: config.RATE_LIMIT_API_MAX,
    disabled: config.RATE_LIMIT_DISABLED,
    keyGenerator: ambilIpKlien,
    message: 'Terlalu banyak permintaan ke API. Coba lagi beberapa saat lagi.',
  });

  const authLimiter = createRateLimiter({
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    max: config.RATE_LIMIT_AUTH_MAX,
    disabled: config.RATE_LIMIT_DISABLED,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => {
      const ip = ambilIpKlien(req);
      const email = String(
        req.body?.email || req.body?.surel || req.body?.username || req.pengguna?.email || '',
      ).trim().toLowerCase();
      return email ? `${ip}:${email}` : ip;
    },
    message: 'Terlalu banyak percobaan login yang gagal.',
  });

  const registerLimiter = createRateLimiter({
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    max: config.RATE_LIMIT_REGISTER_MAX || config.RATE_LIMIT_AUTH_MAX,
    disabled: config.RATE_LIMIT_DISABLED,
    keyGenerator: ambilIpKlien,
    message: 'Terlalu banyak percobaan pendaftaran dari alamat ini.',
  });

  const uploadLimiter = createRateLimiter({
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    max: config.RATE_LIMIT_UPLOAD_MAX,
    disabled: config.RATE_LIMIT_DISABLED,
    keyGenerator: (req) => (req.pengguna ? `user:${req.pengguna.id}` : ambilIpKlien(req)),
    message: 'Batas pemeriksaan dokumen sementara tercapai. Tunggu beberapa saat sebelum mengunggah lagi.',
  });

  const app = express();
  app.disable('x-powered-by');
  if (config.TRUST_PROXY) app.set('trust proxy', 1);

  /* ---- Security headers (termasuk Content-Security-Policy) ---- */
  app.use(createSecurityHeaders(config));

  /* ---- CORS ---- */
  const allowedOrigins = config.CORS_ORIGIN === '*'
    ? null
    : config.CORS_ORIGIN.split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean);

  function isSameOriginRequest(req, normalizedOrigin) {
    const rawHost = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
    if (!rawHost) return false;
    const rawProto = String(req.get('x-forwarded-proto') || req.protocol || 'http')
      .split(',')[0].trim().toLowerCase();
    return normalizedOrigin === `${rawProto}://${rawHost}`.replace(/\/+$/, '');
  }

  app.use(cors((req, cb) => {
    const origin = req.get('origin');
    const baseOptions = {
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
      exposedHeaders: ['Content-Length', 'X-Total-Count', 'X-RateLimit-Limit', 'X-RateLimit-Remaining'],
      maxAge: 86400,
    };

    // Permintaan same-origin / server-to-server / CLI tidak selalu punya header Origin
    if (!origin) return cb(null, { ...baseOptions, origin: true, credentials: Boolean(allowedOrigins) });
    if (!allowedOrigins) return cb(null, { ...baseOptions, origin: true, credentials: false });

    const normalized = String(origin).trim().replace(/\/+$/, '');
    if (isSameOriginRequest(req, normalized) || allowedOrigins.includes(normalized)) {
      return cb(null, { ...baseOptions, origin: true, credentials: true });
    }
    return cb(new AppError(403, `Origin tidak diizinkan oleh kebijakan CORS: ${origin}`));
  }));

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  /* ---- Request logger sederhana ---- */
  if (process.env.NODE_ENV !== 'test') {
    app.use((req, res, next) => {
      const mulai = Date.now();
      res.on('finish', () => {
        console.log(`${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - mulai} ms)`);
      });
      next();
    });
  }

  /* ---- Rute REST API ---- */
  const apiRouter = createApiRouter({
    config,
    db,
    tokenService,
    authMiddleware,
    uploadMiddleware,
    authLimiter,
    registerLimiter,
    uploadLimiter,
    aiConfigService,
    extractorService,
    llmService,
    corpusSimilarityService,
    externalReferencesService,
    paymentService,
  });

  async function ensureDbReady(req, res, next) {
    res.setHeader('X-Storage-Mode', config.STORAGE_MODE);
    try {
      if (db.ready) await db.ready;
      return next();
    } catch (err) {
      console.error('[db] Gagal menyiapkan koneksi database:', err);
      return next(new AppError(503, 'Layanan database sedang tidak tersedia. Silakan coba lagi beberapa saat lagi.'));
    }
  }

  app.use('/api', ensureDbReady, apiLimiter, apiRouter);

  /* ---- Proteksi jalur internal ---- */
  app.use((req, res, next) => {
    if (JALUR_INTERNAL.some((pola) => pola.test(req.path))) {
      return next(new AppError(403, 'Akses ke jalur internal ditolak.'));
    }
    return next();
  });

  /* ---- Penyajian SPA Vue 3 + Vite (dist/) ---- */
  const distIndex = path.join(config.DIST_DIR, 'index.html');

  app.use(express.static(config.DIST_DIR, {
    index: 'index.html',
    dotfiles: 'deny',
    setHeaders: (res, filePath) => {
      // File ber-hash di dist/assets/ dapat di-cache panjang; index.html selalu no-cache
      if (/[\\/]assets[\\/]/.test(filePath)) {
        res.set('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        res.set('Cache-Control', 'no-cache');
      }
    },
  }));

  app.get(/^(?!\/api(?:\/|$)).*/, (req, res, next) => {
    if (EKSTENSI_ASET.test(req.path)) return next();
    if (!req.accepts('html')) return next();
    if (!fs.existsSync(distIndex)) {
      return res.status(503).send(
        'Frontend SPA belum dibangun (dist/index.html tidak ditemukan). Jalankan "npm run build" terlebih dahulu.',
      );
    }
    return res.sendFile(distIndex);
  });

  /* ---- 404 & Central Error Handler ---- */
  app.use(notFoundHandler);
  app.use(createErrorHandler(config));

  /* ---- Lifecycle cleanup (tutup DB & timer rate limiter) ---- */
  function cleanup() {
    apiLimiter.stop();
    authLimiter.stop();
    registerLimiter.stop();
    uploadLimiter.stop();
    db.close();
  }

  app.locals.context = {
    config,
    db,
    aiConfigService,
    externalReferencesService,
    paymentService,
    cleanup,
  };

  return {
    app,
    config,
    db,
    aiConfigService,
    externalReferencesService,
    paymentService,
    cleanup,
  };
}

module.exports = { createApp };
