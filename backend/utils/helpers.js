'use strict';

const crypto = require('crypto');
const fs = require('fs');

/** Mengambil nilai field pertama yang terisi dari beberapa kemungkinan nama. */
function ambilField(sumber, ...namaField) {
  if (!sumber) return '';
  for (const nama of namaField) {
    const nilai = sumber[nama];
    if (nilai !== undefined && nilai !== null && String(nilai).trim() !== '') {
      return String(nilai).trim();
    }
  }
  return '';
}

/** Memformat ukuran berkas agar mudah dibaca. */
function ukuranTerbaca(bytes) {
  if (!bytes) return '0 B';
  const satuan = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), satuan.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${satuan[i]}`;
}

/** Menyeragamkan jenis dokumen dari kode form (proposal/laporan) ke label resmi. */
function normalisasiJenisDokumen(nilai) {
  const teks = String(nilai || '').toLowerCase();
  if (!teks) return 'Proposal Tugas Akhir';
  if (teks.includes('proposal')) return 'Proposal Tugas Akhir';
  if (teks.includes('laporan') || teks.includes('skripsi') || teks.includes('tugas akhir')) {
    return 'Laporan Tugas Akhir';
  }
  return String(nilai).trim();
}

/** Membuat ID hasil analisis: PLG-YYYYMMDD-XXXXXXXX. */
function buatIdHasil(tanggal = new Date()) {
  const ymd = tanggal.toISOString().slice(0, 10).replace(/-/g, '');
  return `PLG-${ymd}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

/** Membuat ID pengguna: USR-XXXXXXXX. */
function buatIdPengguna() {
  return `USR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

/** Membuat ID transaksi pembayaran: INV-YYYYMMDD-XXXXXXXX. */
function buatIdTransaksi(tanggal = new Date()) {
  const ymd = tanggal.toISOString().slice(0, 10).replace(/-/g, '');
  return `INV-${ymd}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

/** Membuat ID job analisis asinkron: JOB-YYYYMMDD-XXXXXXXX. */
function buatIdJob(tanggal = new Date()) {
  const ymd = tanggal.toISOString().slice(0, 10).replace(/-/g, '');
  return `JOB-${ymd}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

/** Mengambil kunci periode bulan saat ini (YYYY-MM). */
function periodeBulanSekarang(tanggal = new Date()) {
  return tanggal.toISOString().slice(0, 7);
}

/** Menghapus berkas unggahan secara aman. */
function hapusBerkas(file) {
  if (!file || !file.path) return Promise.resolve();
  return fs.promises.unlink(file.path).catch(() => { /* berkas sudah tidak ada -> diabaikan */ });
}

/** Mengubah nilai apa pun menjadi angka; NaN bila tidak dapat dikonversi. */
function keAngka(nilai, bawaan = NaN) {
  const angka = Number(nilai);
  return Number.isFinite(angka) ? angka : bawaan;
}

/** Membatasi angka pada rentang min..max. */
function batasiAngka(nilai, min, max) {
  if (!Number.isFinite(nilai)) return nilai;
  return Math.min(Math.max(nilai, min), max);
}

/** Mengubah nilai apa pun (true / 'true' / 'ya' / 1) menjadi boolean. */
function keBoolean(nilai) {
  if (typeof nilai === 'boolean') return nilai;
  const teks = String(nilai === undefined || nilai === null ? '' : nilai).trim().toLowerCase();
  return ['true', 'ya', 'yes', '1', 'ada', 'terdapat', 'lengkap'].includes(teks);
}

/** Menyeragamkan kunci untuk pencocokan longgar (huruf kecil, tanpa simbol). */
function kunciLonggar(teks) {
  return String(teks || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** Jeda non-blocking (ms). */
function jedaMs(ms) {
  return new Promise((selesai) => setTimeout(selesai, ms));
}

module.exports = {
  ambilField,
  ukuranTerbaca,
  normalisasiJenisDokumen,
  buatIdHasil,
  buatIdPengguna,
  buatIdTransaksi,
  buatIdJob,
  periodeBulanSekarang,
  hapusBerkas,
  keAngka,
  batasiAngka,
  keBoolean,
  kunciLonggar,
  jedaMs,
};
