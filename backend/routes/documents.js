'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const { AppError } = require('../utils/errors');
const {
  ambilField,
  ukuranTerbaca,
  normalisasiJenisDokumen,
  buatIdHasil,
  hapusBerkas,
} = require('../utils/helpers');

function createDocumentsRouter({
  config,
  db,
  authMiddleware,
  uploadMiddleware,
  uploadLimiter,
  aiConfigService,
  extractorService,
  llmService,
  corpusSimilarityService,
  paymentService,
}) {
  const router = express.Router();
  const { wajibLogin } = authMiddleware;
  const { terimaBerkas } = uploadMiddleware;

  function bolehAksesRekaman(pengguna, rekaman) {
    if (!pengguna || !rekaman) return false;
    if (pengguna.peran === config.PERAN_ADMIN) return true;
    const pemilik = rekaman.document_metadata && rekaman.document_metadata.user_id;
    return Boolean(pemilik) && pemilik === pengguna.id;
  }

  async function tanganiUnggah(req, res, next) {
    const berkas = (req.files && req.files[0]) || null;

    try {
      if (!berkas) {
        throw new AppError(400,
          'Berkas dokumen wajib diunggah pada field "file" (multipart/form-data).');
      }
      if (!berkas.size) {
        throw new AppError(400, 'Berkas kosong atau tidak dapat dibaca.');
      }

      const statusLangganan = paymentService.getSubscriptionStatus(req.pengguna);
      if (statusLangganan.kuota_habis) {
        throw new AppError(402,
          `Kuota pemeriksaan gratis bulan ini (${statusLangganan.kuota_bulanan}×/bulan) sudah habis. `
          + 'Upgrade ke paket Premium untuk pemeriksaan tanpa batas dan ukuran berkas hingga '
          + `${config.PREMIUM_MAX_FILE_MB} MB.`,
          {
            code: 'QUOTA_EXCEEDED',
            kuota_bulanan: statusLangganan.kuota_bulanan,
            terpakai_bulan_ini: statusLangganan.terpakai_bulan_ini,
            periode_bulan: statusLangganan.periode_bulan,
          });
      }

      const batasMb = statusLangganan.maks_ukuran_mb;
      if (berkas.size > batasMb * 1024 * 1024) {
        const saranUpgrade = !statusLangganan.is_premium && !statusLangganan.is_admin
          ? ` Upgrade ke paket Premium untuk batas ukuran berkas hingga ${config.PREMIUM_MAX_FILE_MB} MB.`
          : '';
        throw new AppError(400,
          `Ukuran berkas ${ukuranTerbaca(berkas.size)} melebihi batas ${batasMb} MB `
          + `untuk paket ${statusLangganan.paket}.${saranUpgrade}`,
          {
            code: 'FILE_SIZE_EXCEEDED',
            maks_ukuran_mb: batasMb,
            ukuran_byte: berkas.size,
            paket: statusLangganan.paket,
          });
      }

      if (path.extname(berkas.originalname).toLowerCase() === '.doc') {
        throw new AppError(400,
          'Format Word 97-2003 (.doc) belum didukung. Buka berkas di Word lalu '
          + '"Save As" ke .docx (atau ekspor ke PDF), kemudian unggah kembali.',
          { format: '.doc', didukung: ['pdf', 'docx'] });
      }

      const akun         = req.pengguna || {};
      const nim          = ambilField(req.body, 'nim', 'NIM', 'nim_mahasiswa', 'nimMahasiswa')
        || String(akun.nim || '').trim();
      const nama         = ambilField(req.body, 'nama', 'nama_mahasiswa', 'namaMahasiswa', 'nama_mhs')
        || String(akun.nama || '').trim();
      const judul        = ambilField(req.body, 'judul', 'judul_dokumen', 'judulDokumen', 'title');
      const jenisMasukan = ambilField(req.body, 'jenis_dokumen', 'jenisDokumen', 'jenis', 'jenisKode', 'type');

      if (nim && !/^[0-9]{8,12}$/.test(nim)) {
        throw new AppError(400, 'Metadata "nim" harus berupa angka 8-12 digit.', { nim });
      }
      if (!judul) throw new AppError(400, 'Metadata "judul" wajib diisi.');
      if (judul.length < 5) {
        throw new AppError(400, 'Metadata "judul" minimal 5 karakter.', { judul });
      }

      const jenisDokumen = normalisasiJenisDokumen(jenisMasukan);

      const ekstraksi = await extractorService.ekstraksiTeksDokumen(
        berkas.path,
        berkas.mimetype,
        berkas.originalname,
      );
      console.log(`[ekstraksi] ${berkas.originalname}: format=${ekstraksi.format}, `
        + `${ekstraksi.kata} kata, ${ekstraksi.karakter} karakter`
        + (ekstraksi.halaman ? `, ${ekstraksi.halaman} halaman` : ''));

      const waktuProses = new Date();
      const { analisis, info } = await llmService.analisisDokumen({
        nim,
        nama: nama || 'Tidak disebutkan',
        judul,
        jenis_dokumen: jenisDokumen,
      }, ekstraksi, req);

      const pengaturan = aiConfigService.konfigLlm();

      let analisisAkhir = analisis;
      let teksKorpusSimpan = null;
      let engineLabel = info.label;

      if (corpusSimilarityService) {
        const hasilKorpus = corpusSimilarityService.analisisKemiripanKorpus({
          teks: ekstraksi.teks,
          userId: akun.id || null,
          userEmail: akun.email || null,
        });
        const { analisisGabungan, ringkasanKorpus } = corpusSimilarityService.gabungkanDenganAnalisisLlm({
          analisis,
          corpus: hasilKorpus,
          klasifikasiFn: aiConfigService.klasifikasiIndikasi,
          tampilSumber: pengaturan.tampilSumber,
        });
        analisisAkhir = analisisGabungan;
        teksKorpusSimpan = {
          teks_lengkap: corpusSimilarityService.potongTeksKorpus(ekstraksi.teks),
          teks_hash: hasilKorpus.teks_hash,
          jumlah_kata: ekstraksi.kata,
        };
        if (ringkasanKorpus.skor_korpus > 0) {
          engineLabel = `${info.label} + Korpus Internal`;
        }
        console.log(`[korpus] pembanding=${ringkasanKorpus.total_dokumen_pembanding} `
          + `| skor_korpus=${ringkasanKorpus.skor_korpus}% `
          + `| cocok=${ringkasanKorpus.jumlah_dokumen_cocok}`
          + (ringkasanKorpus.skor_revisi_sendiri > 0
            ? ` | revisi_sendiri=${ringkasanKorpus.skor_revisi_sendiri}%`
            : ''));
      }

      console.log(`[analisis] ${engineLabel} | skor ${analisisAkhir.overall_similarity_score}% `
        + `(${analisisAkhir.classification_level}) | ${analisisAkhir.flagged_passages.length} temuan `
        + `| ${info.durasi_ms} ms${info.peringatan ? ` | peringatan: ${info.peringatan}` : ''}`);

      const rekaman = {
        ...analisisAkhir,
        id: buatIdHasil(waktuProses),
        created_at: waktuProses.toISOString(),
        analysis_engine: engineLabel,
        llm: {
          mode: info.mode,
          model: info.model,
          endpoint_host: info.endpoint_host,
          json_mode: info.json_mode,
          percobaan: info.percobaan,
          durasi_ms: info.durasi_ms,
          jumlah_kata_terkirim: info.jumlah_kata_terkirim,
          teks_dipotong: info.teks_dipotong,
          bagian: info.bagian === undefined ? 1 : info.bagian,
          koreksi: info.koreksi === true,
          token: info.token,
          peringatan: info.peringatan,
        },
        berkas: {
          nama_asli: berkas.originalname,
          nama_tersimpan: berkas.filename,
          ekstensi: path.extname(berkas.originalname).toLowerCase(),
          mime_type: berkas.mimetype,
          ukuran_byte: berkas.size,
          ukuran: ukuranTerbaca(berkas.size),
        },
      };

      if (!pengaturan.tampilSumber && Array.isArray(rekaman.flagged_passages)) {
        rekaman.flagged_passages = rekaman.flagged_passages.map((temuan) => ({
          ...temuan,
          source_reference: null,
        }));
      }

      if (pengaturan.simpanRiwayat) {
        db.insertResult(teksKorpusSimpan ? { ...rekaman, _corpus_teks: teksKorpusSimpan } : rekaman);
      } else {
        console.log('[simpan] simpanRiwayat=false -> hasil tidak dimasukkan ke riwayat.');
      }

      if (req.pengguna && req.pengguna.id) {
        db.recordQuotaUsage(req.pengguna.id, rekaman.id, statusLangganan.periode_bulan, rekaman.created_at);
      }

      res.status(201).json(rekaman);
    } catch (err) {
      hapusBerkas(berkas);
      next(err);
    }
  }

  /* ------------------------- POST /api/upload ------------------------------ */
  router.post('/upload', wajibLogin, uploadLimiter, terimaBerkas, tanganiUnggah);
  router.post('/documents', wajibLogin, uploadLimiter, terimaBerkas, tanganiUnggah);
  router.post('/documents/analyze', wajibLogin, uploadLimiter, terimaBerkas, tanganiUnggah);

  /* ---------------------- GET /api/history & /api/results ------------------ */
  // Menggunakan queryResults(req.query, req.pengguna) agar pengguna non-admin
  // tetap terisolasi ke datanya sendiri SEKALIGUS mendukung penuh filter
  // klasifikasi, pencarian q, rentang tanggal (dari/sampai), dan paging.
  function tanganiDaftarRiwayat(req, res) {
    const { total, limit, offset, data } = db.queryResults(req.query, req.pengguna);
    res.set('X-Total-Count', String(total));
    res.json({
      status: 'success',
      total,
      count: data.length,
      limit,
      offset,
      data,
    });
  }

  router.get('/history', wajibLogin, tanganiDaftarRiwayat);
  router.get('/results', wajibLogin, tanganiDaftarRiwayat);

  /* --------------------------- GET /api/results/:id ------------------------ */
  router.get('/results/:id', wajibLogin, (req, res, next) => {
    const id = String(req.params.id || '').trim();
    const rekaman = db.findResultById(id);

    if (!rekaman) {
      return next(new AppError(404, `Hasil analisis dengan id "${id}" tidak ditemukan.`));
    }
    if (!bolehAksesRekaman(req.pengguna, rekaman)) {
      return next(new AppError(403, 'Akses ditolak: hasil analisis ini milik akun lain.', { id }));
    }
    return res.json(rekaman);
  });

  /* ------------------------ GET /api/results/:id/file ---------------------- */
  router.get('/results/:id/file', wajibLogin, (req, res, next) => {
    const id = String(req.params.id || '').trim();
    const rekaman = db.findResultById(id);

    if (!rekaman) {
      return next(new AppError(404, `Hasil analisis dengan id "${id}" tidak ditemukan.`));
    }
    if (!bolehAksesRekaman(req.pengguna, rekaman)) {
      return next(new AppError(403, 'Akses ditolak: berkas ini milik akun lain.', { id }));
    }

    const namaTersimpan = rekaman.berkas && rekaman.berkas.nama_tersimpan
      ? path.basename(rekaman.berkas.nama_tersimpan)
      : '';
    if (!namaTersimpan) {
      return next(new AppError(404, 'Metadata berkas dokumen tidak tersedia.'));
    }

    const jalur = path.join(config.UPLOAD_DIR, namaTersimpan);
    if (!fs.existsSync(jalur)) {
      return next(new AppError(404, 'Berkas fisik tidak ditemukan di penyimpanan server.'));
    }

    const namaAsli = (rekaman.berkas && rekaman.berkas.nama_asli) || namaTersimpan;
    return res.download(jalur, namaAsli);
  });

  /* -------------------------- DELETE /api/results/:id ---------------------- */
  router.delete('/results/:id', wajibLogin, (req, res, next) => {
    const id = String(req.params.id || '').trim();
    const rekaman = db.findResultById(id);

    if (!rekaman) {
      return next(new AppError(404, `Hasil analisis dengan id "${id}" tidak ditemukan.`));
    }
    if (!bolehAksesRekaman(req.pengguna, rekaman)) {
      return next(new AppError(403, 'Akses ditolak: hasil analisis ini milik akun lain.', { id }));
    }

    const dihapus = db.deleteResultById(rekaman.id);
    if (dihapus && dihapus.berkas && dihapus.berkas.nama_tersimpan) {
      const jalur = path.join(config.UPLOAD_DIR, dihapus.berkas.nama_tersimpan);
      fs.promises.unlink(jalur).catch(() => { /* berkas sudah tidak ada */ });
    }

    return res.json({ status: 'success', message: `Hasil analisis ${id} dihapus.`, id: rekaman.id });
  });

  return router;
}

module.exports = { createDocumentsRouter };
