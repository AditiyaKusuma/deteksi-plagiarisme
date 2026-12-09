'use strict';

const fs = require('fs');
const path = require('path');
const { AppError } = require('../utils/errors');

let cachedPdfParse = null;
let cachedMammoth = null;

function loadPdfParse() {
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
        const PDFParse = loadPdfParse();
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
