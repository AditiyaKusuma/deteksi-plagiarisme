'use strict';

const multer = require('multer');
const path = require('path');
const crypto = require('crypto');
const { AppError } = require('../utils/errors');

function createUploadMiddleware(config) {
  const penyimpanan = multer.diskStorage({
    destination: (req, file, cb) => cb(null, config.UPLOAD_DIR),
    filename: (req, file, cb) => {
      const ekstensi = path.extname(file.originalname).toLowerCase();
      cb(null, `dokumen-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ekstensi}`);
    },
  });

  const upload = multer({
    storage: penyimpanan,
    limits: { fileSize: config.MAX_FILE_SIZE, files: 1, fields: 30 },
    fileFilter: (req, file, cb) => {
      const ekstensi = path.extname(file.originalname).toLowerCase();
      if (!config.ALLOWED_EXT.includes(ekstensi)) {
        return cb(new AppError(400,
          'Format berkas tidak didukung. Gunakan berkas PDF atau DOCX '
          + '(.doc Word 97-2003 harus disimpan ulang sebagai .docx).'));
      }
      return cb(null, true);
    },
  });

  function terimaBerkas(req, res, next) {
    upload.any()(req, res, (err) => {
      if (err) return next(err);
      return next();
    });
  }

  return { upload, terimaBerkas };
}

module.exports = { createUploadMiddleware };
