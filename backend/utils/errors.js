'use strict';

/** Error aplikasi dengan kode HTTP agar dapat ditangani middleware error. */
class AppError extends Error {
  constructor(statusCode, message, detail) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.detail = detail || null;
  }
}

module.exports = { AppError };
