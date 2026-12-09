'use strict';

/**
 * Middleware security headers HTTP (setara fungsi inti helmet tanpa dependensi
 * tambahan). Melindungi aplikasi dari XSS (CSP), MIME sniffing, clickjacking,
 * dan kebocoran referrer.
 */
function buildContentSecurityPolicy(config = {}) {
  const isProd = process.env.NODE_ENV === 'production';
  const midtransOrigins = ['https://app.sandbox.midtrans.com', 'https://app.midtrans.com'];
  const scriptSrc = ["'self'", ...midtransOrigins];
  const frameSrc = ["'self'", ...midtransOrigins];
  const connectSrc = ["'self'", ...midtransOrigins];

  if (!isProd) {
    connectSrc.push(
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'ws://localhost:5173',
      'ws://127.0.0.1:5173',
    );
  }

  // Izinkan origin CORS yang dikonfigurasi secara eksplisit (selain '*')
  const corsRaw = String(config.CORS_ORIGIN || '').trim();
  if (corsRaw && corsRaw !== '*') {
    corsRaw.split(',').map((o) => o.trim()).filter(Boolean).forEach((origin) => {
      if (!connectSrc.includes(origin)) connectSrc.push(origin);
    });
  }

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    `script-src ${scriptSrc.join(' ')}`,
    `frame-src ${frameSrc.join(' ')}`,
    `connect-src ${connectSrc.join(' ')}`,
  ].join('; ');
}

function createSecurityHeaders(config = {}) {
  const cspHeader = buildContentSecurityPolicy(config);

  return function securityHeadersMiddleware(req, res, next) {
    res.setHeader('Content-Security-Policy', cspHeader);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');

    if (req.secure || req.get('x-forwarded-proto') === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    }

    next();
  };
}

const securityHeaders = createSecurityHeaders();

module.exports = { securityHeaders, createSecurityHeaders, buildContentSecurityPolicy };
