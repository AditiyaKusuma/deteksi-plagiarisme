'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { AppError } = require('../utils/errors');

let cachedPdfParse = null;
let cachedPdfWorkerPromise = null;
let cachedMammoth = null;

/**
 * Polyfill minimal DOMMatrix / ImageData / Path2D untuk ekstraksi teks PDF
 * di lingkungan serverless (mis. Vercel) saat dependensi native @napi-rs/canvas
 * tidak tersedia atau tidak ikut ter-trace oleh bundler.
 */
function ensurePdfRuntimePolyfills() {
  if (typeof globalThis.DOMMatrix === 'undefined') {
    globalThis.DOMMatrix = class DOMMatrixPolyfill {
      constructor(init) {
        this.a = 1;
        this.b = 0;
        this.c = 0;
        this.d = 1;
        this.e = 0;
        this.f = 0;
        if (Array.isArray(init) && init.length >= 6) {
          [this.a, this.b, this.c, this.d, this.e, this.f] = init.map(Number);
        } else if (init && typeof init === 'object') {
          if (typeof init.a === 'number') this.a = init.a;
          if (typeof init.b === 'number') this.b = init.b;
          if (typeof init.c === 'number') this.c = init.c;
          if (typeof init.d === 'number') this.d = init.d;
          if (typeof init.e === 'number') this.e = init.e;
          if (typeof init.f === 'number') this.f = init.f;
        }
      }

      multiplySelf(other) {
        if (!other) return this;
        const a = this.a * other.a + this.c * other.b;
        const b = this.b * other.a + this.d * other.b;
        const c = this.a * other.c + this.c * other.d;
        const d = this.b * other.c + this.d * other.d;
        const e = this.a * other.e + this.c * other.f + this.e;
        const f = this.b * other.e + this.d * other.f + this.f;
        this.a = a;
        this.b = b;
        this.c = c;
        this.d = d;
        this.e = e;
        this.f = f;
        return this;
      }

      preMultiplySelf(other) {
        if (!other) return this;
        const a = other.a * this.a + other.c * this.b;
        const b = other.b * this.a + other.d * this.b;
        const c = other.a * this.c + other.c * this.d;
        const d = other.b * this.c + other.d * this.d;
        const e = other.a * this.e + other.c * this.f + other.e;
        const f = other.b * this.e + other.d * this.f + other.f;
        this.a = a;
        this.b = b;
        this.c = c;
        this.d = d;
        this.e = e;
        this.f = f;
        return this;
      }

      translate(tx = 0, ty = 0) {
        const next = new globalThis.DOMMatrix([this.a, this.b, this.c, this.d, this.e, this.f]);
        next.e += next.a * tx + next.c * ty;
        next.f += next.b * tx + next.d * ty;
        return next;
      }

      scale(sx = 1, sy = sx) {
        const next = new globalThis.DOMMatrix([this.a, this.b, this.c, this.d, this.e, this.f]);
        next.a *= sx;
        next.b *= sx;
        next.c *= sy;
        next.d *= sy;
        return next;
      }

      invertSelf() {
        const det = this.a * this.d - this.b * this.c;
        if (!det) return this;
        const a = this.d / det;
        const b = -this.b / det;
        const c = -this.c / det;
        const d = this.a / det;
        const e = (this.c * this.f - this.d * this.e) / det;
        const f = (this.b * this.e - this.a * this.f) / det;
        this.a = a;
        this.b = b;
        this.c = c;
        this.d = d;
        this.e = e;
        this.f = f;
        return this;
      }
    };
  }

  if (typeof globalThis.ImageData === 'undefined') {
    globalThis.ImageData = class ImageDataPolyfill {
      constructor(width, height) {
        this.width = Number(width) || 0;
        this.height = Number(height) || 0;
        this.data = new Uint8ClampedArray(this.width * this.height * 4);
      }
    };
  }

  if (typeof globalThis.Path2D === 'undefined') {
    globalThis.Path2D = class Path2DPolyfill {
      addPath() {}
      rect() {}
    };
  }
}

/**
 * Pra-muat worker pdf.js ke globalThis.pdfjsWorker memakai specifier statis agar
 * bundler serverless (Vercel NFT) selalu menyertakan berkas worker dan pdf-parse
 * tidak gagal melakukan dynamic import('./pdf.worker.mjs') di runtime.
 */
async function ensurePdfWorkerLoaded() {
  if (globalThis.pdfjsWorker && globalThis.pdfjsWorker.WorkerMessageHandler) {
    return globalThis.pdfjsWorker;
  }
  if (!cachedPdfWorkerPromise) {
    cachedPdfWorkerPromise = (async () => {
      try {
        const workerMod = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
        if (workerMod && workerMod.WorkerMessageHandler) {
          globalThis.pdfjsWorker = workerMod;
          return workerMod;
        }
      } catch {
        /* fallback ke worker bawaan di paket pdf-parse */
      }

      try {
        const pdfParseEntry = require.resolve('pdf-parse');
        const bundledWorker = path.join(path.dirname(pdfParseEntry), 'pdf.worker.mjs');
        if (fs.existsSync(bundledWorker)) {
          const workerMod = await import(pathToFileURL(bundledWorker).href);
          if (workerMod && workerMod.WorkerMessageHandler) {
            globalThis.pdfjsWorker = workerMod;
            return workerMod;
          }
        }
      } catch {
        /* biarkan pdf-parse memakai mekanisme bawaan */
      }

      return null;
    })();
  }
  return cachedPdfWorkerPromise;
}

async function loadPdfParse() {
  ensurePdfRuntimePolyfills();
  await ensurePdfWorkerLoaded();
  if (!cachedPdfParse) {
    // Dimuat secara lazy agar cold start serverless (auth/health) tidak terbebani
    // atau gagal oleh dependensi native pdfjs-dist / @napi-rs/canvas.
    ({ PDFParse: cachedPdfParse } = require('pdf-parse'));
  }
  return cachedPdfParse;
}

function loadMammoth() {
  if (!cachedMammoth) {
    cachedMammoth = require('mammoth');
  }
  return cachedMammoth;
}

function jenisDokumenEkstraksi(filePath, mimeType) {
  const ekstensi = path.extname(String(filePath || '')).toLowerCase();
  const mime = String(mimeType || '').toLowerCase();

  if (ekstensi === '.pdf' || mime === 'application/pdf') return 'pdf';
  if (
    ekstensi === '.docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return 'docx';
  }
  return null;
}

function rapikanTeks(teks) {
  return String(teks || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function hitungKata(teks) {
  const bersih = String(teks || '').trim();
  return bersih ? bersih.split(/\s+/).length : 0;
}

/**
 * Validasi isi berkas lewat magic bytes agar berkas palsu yang hanya diubah
 * ekstensinya langsung ditolak sebelum diurai.
 *   PDF  -> "%PDF-" (25 50 44 46 2D)
 *   DOCX -> ZIP header "PK\x03\x04" / "PK\x05\x06" / "PK\x07\x08"
 */
function validasiMagicBytes(filePath, format, namaBerkas) {
  const header = Buffer.alloc(8);
  const fd = fs.openSync(filePath, 'r');
  let bytesRead;
  try {
    bytesRead = fs.readSync(fd, header, 0, 8, 0);
  } finally {
    fs.closeSync(fd);
  }

  if (format === 'pdf') {
    const isPdf = bytesRead >= 5 && header.subarray(0, 5).toString('ascii') === '%PDF-';
    if (!isPdf) {
      throw new AppError(
        400,
        `Isi berkas "${namaBerkas}" bukan dokumen PDF yang valid (signature %PDF- tidak ditemukan).`,
        { format, validasi: 'magic_bytes' },
      );
    }
  } else if (format === 'docx') {
    const isZip = bytesRead >= 4
      && header[0] === 0x50
      && header[1] === 0x4b
      && (header[2] === 0x03 || header[2] === 0x05 || header[2] === 0x07);
    if (!isZip) {
      throw new AppError(
        400,
        `Isi berkas "${namaBerkas}" bukan dokumen DOCX yang valid (header OOXML/ZIP tidak ditemukan).`,
        { format, validasi: 'magic_bytes' },
      );
    }
  }
}

function createExtractorService(config) {
  async function ekstraksiTeksDokumen(filePath, mimeType, namaAsli) {
    const namaBerkas = String(namaAsli || path.basename(String(filePath || '')));
    const format = jenisDokumenEkstraksi(filePath, mimeType);

    if (!format) {
      const ekstensi = path.extname(String(filePath || '')).toLowerCase() || '(tanpa ekstensi)';
      throw new AppError(400,
        `Berkas "${namaBerkas}" berformat ${ekstensi} sehingga teksnya belum dapat diekstraksi. `
        + 'Simpan ulang dokumen sebagai PDF atau DOCX (.docx), lalu unggah kembali.',
        { format: ekstensi });
    }

    validasiMagicBytes(filePath, format, namaBerkas);

    let teks;
    let halaman = null;

    try {
      if (format === 'pdf') {
        const PDFParse = await loadPdfParse();
        const parser = new PDFParse({ data: new Uint8Array(fs.readFileSync(filePath)) });
        try {
          const keluaran = await parser.getText();
          teks = keluaran.text;
          halaman = keluaran.total || (Array.isArray(keluaran.pages) ? keluaran.pages.length : null);
        } finally {
          await parser.destroy().catch(() => { /* sudah dilepas */ });
        }
      } else {
        const mammoth = loadMammoth();
        const keluaran = await mammoth.extractRawText({ path: filePath });
        teks = keluaran.value;
      }
    } catch (err) {
      throw new AppError(400,
        `Berkas "${namaBerkas}" tidak dapat dibaca (${err.message}). `
        + 'Pastikan berkas PDF/DOCX tidak rusak dan tidak terproteksi kata sandi.',
        { format, penyebab: err.message });
    }

    const teksBersih = rapikanTeks(teks);
    const jumlahKata = hitungKata(teksBersih);

    if (!teksBersih || jumlahKata < config.MIN_KATA_TEREKSTRAKSI) {
      const pesan = !teksBersih
        ? `Teks tidak dapat diekstraksi dari berkas "${namaBerkas}". `
          + 'Kemungkinan dokumen hasil pemindaian (gambar) tanpa lapisan teks. '
          + 'Unggah PDF/DOCX yang teksnya dapat diseleksi, bukan hasil scan.'
        : `Teks dari berkas "${namaBerkas}" terlalu pendek (${jumlahKata} kata). `
          + `Minimal ${config.MIN_KATA_TEREKSTRAKSI} kata agar dapat dianalisis.`;
      throw new AppError(400, pesan, { format, jumlah_kata: jumlahKata });
    }

    return {
      format,
      teks: teksBersih,
      karakter: teksBersih.length,
      kata: jumlahKata,
      halaman,
    };
  }

  function ringkasEkstraksi(ekstraksi) {
    return {
      format: ekstraksi.format,
      jumlah_karakter: ekstraksi.karakter,
      jumlah_kata: ekstraksi.kata,
      jumlah_halaman: ekstraksi.halaman,
      cuplikan: ekstraksi.teks.slice(0, 300),
    };
  }

  return {
    ekstraksiTeksDokumen,
    ringkasEkstraksi,
    rapikanTeks,
    hitungKata,
  };
}

module.exports = { createExtractorService };
