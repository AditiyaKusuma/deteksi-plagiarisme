'use strict';

function formatDurasiTunggu(detik) {
  const s = Math.max(Math.ceil(Number(detik) || 1), 1);
  if (s >= 60) {
    const menit = Math.ceil(s / 60);
    return `${menit} menit`;
  }
  return `${s} detik`;
}

/**
 * Rate limiter in-memory (fixed window per kunci) tanpa dependensi luar.
 * Mencegah brute-force login, spam registrasi, dan penyalahgunaan kuota LLM.
 */
function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 100,
  message = 'Terlalu banyak permintaan. Silakan coba lagi beberapa saat lagi.',
  keyGenerator = (req) => req.ip || req.socket?.remoteAddress || 'unknown',
  skipSuccessfulRequests = false,
  disabled = false,
} = {}) {
  const buckets = new Map();

  // Pembersihan berkala agar memori tidak tumbuh tak terbatas.
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets.entries()) {
      if (entry.resetAt <= now) buckets.delete(key);
    }
  }, Math.min(windowMs, 60_000));
  if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

  function middleware(req, res, next) {
    if (disabled) return next();

    const now = Date.now();
    const key = String(keyGenerator(req) || 'unknown');
    let entry = buckets.get(key);

    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }

    entry.count += 1;
    const remaining = Math.max(max - entry.count, 0);
    const resetSeconds = Math.max(Math.ceil((entry.resetAt - now) / 1000), 1);

    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > max) {
      res.setHeader('Retry-After', String(resetSeconds));
      const baseMsg = String(message || 'Terlalu banyak permintaan.').replace(/\s+$/, '');
      const fullMessage = /coba lagi dalam/i.test(baseMsg)
        ? baseMsg
        : `${baseMsg} Coba lagi dalam ${formatDurasiTunggu(resetSeconds)}.`;
      return res.status(429).json({
        status: 'error',
        message: fullMessage,
        detail: {
          retry_after_seconds: resetSeconds,
          retry_after_label: formatDurasiTunggu(resetSeconds),
        },
      });
    }

    if (skipSuccessfulRequests && typeof res.on === 'function') {
      const currentEntry = entry;
      res.on('finish', () => {
        if (res.statusCode < 400 && currentEntry.count > 0) {
          currentEntry.count -= 1;
        }
      });
    }

    return next();
  }

  middleware.reset = () => buckets.clear();
  middleware.stop = () => clearInterval(cleanupTimer);
  return middleware;
}

module.exports = { createRateLimiter };
