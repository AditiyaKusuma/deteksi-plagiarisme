'use strict';

const multer = require('multer');
const { AppError } = require('../utils/errors');
const { ukuranTerbaca } = require('../utils/helpers');

function notFoundHandler(req, res, next) {
  next(new AppError(404, `Rute tidak ditemukan: ${req.method} ${req.originalUrl}`));
}

function createErrorHandler(config) {
  // eslint-disable-next-line no-unused-vars
  return function errorHandler(err, req, res, next) {
    if (err instanceof multer.MulterError) {
      const pesan = err.code === 'LIMIT_FILE_SIZE'
        ? `Ukuran berkas melebihi batas maksimal ${ukuranTerbaca(config.MAX_FILE_SIZE)}.`
        : `Permintaan unggah berkas tidak valid (${err.code}).`;
      return res.status(400).json({ status: 'error', message: pesan });
    }

    const statusCode = err.statusCode || 500;
    if (statusCode >= 500) console.error('[error]', err);

    return res.status(statusCode).json({
      status: 'error',
      message: err.message || 'Terjadi kesalahan pada server.',
      ...(err.detail ? { detail: err.detail } : {}),
    });
  };
}

module.exports = { notFoundHandler, createErrorHandler };
