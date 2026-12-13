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
      const batasByte = config.EFFECTIVE_MAX_FILE_SIZE || config.MAX_FILE_SIZE;
      const pesan = err.code === 'LIMIT_FILE_SIZE'
        ? `Ukuran berkas melebihi batas maksimal ${ukuranTerbaca(batasByte)}.`
        : `Permintaan unggah berkas tidak valid (${err.code}).`;
      return res.status(400).json({ status: 'error', message: pesan });
    }

    const isOperational = err instanceof AppError || err?.isOperational === true;
    const statusCode = err?.statusCode || 500;
    if (statusCode >= 500) console.error('[error]', err);

    // Jangan bocorkan detail error internal / stack / host pada error 5xx non-operasional.
    if (!isOperational && statusCode >= 500) {
      return res.status(statusCode).json({
        status: 'error',
        message: 'Terjadi kesalahan internal pada server. Silakan coba lagi beberapa saat lagi.',
      });
    }

    return res.status(statusCode).json({
      status: 'error',
      message: err.message || 'Terjadi kesalahan pada server.',
      ...(err.detail ? { detail: err.detail } : {}),
    });
  };
}

module.exports = { notFoundHandler, createErrorHandler };
