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
  buatIdJob,
  hapusBerkas,
  keBoolean,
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
  externalReferencesService,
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

  function sanitasiRekamanPublik(rekaman) {
    if (!rekaman || !rekaman.llm) return rekaman;
    const llmAman = { ...rekaman.llm };
    delete llmAman.endpoint_host;
    return {
      ...rekaman,
      llm: llmAman,
    };
  }

  /**
   * Validasi berkas, kuota, metadata, dan ekstraksi teks.
   * Dipakai bersama oleh alur sinkron (POST /api/upload) dan asinkron (POST /api/upload/async).
   */
  async function validasiDanEkstrakUnggahan(req, berkas) {
    if (!berkas) {
      throw new AppError(400,
        'Berkas dokumen wajib diunggah pada field "file" (multipart/form-data).');
    }
    if (!berkas.size) {
      throw new AppError(400, 'Berkas kosong atau tidak dapat dibaca.');
    }

    const statusLangganan = await paymentService.getSubscriptionStatus(req.pengguna);
    const premMaxMbEfektif = statusLangganan.premium_maks_ukuran_mb
      || config.EFFECTIVE_PREMIUM_MAX_FILE_MB
      || config.PREMIUM_MAX_FILE_MB;

    if (statusLangganan.kuota_habis) {
      throw new AppError(402,
        `Kuota pemeriksaan gratis bulan ini (${statusLangganan.kuota_bulanan}×/bulan) sudah habis. `
        + 'Upgrade ke paket Premium untuk pemeriksaan tanpa batas dan ukuran berkas hingga '
        + `${premMaxMbEfektif} MB.`,
        {
          code: 'QUOTA_EXCEEDED',
          kuota_bulanan: statusLangganan.kuota_bulanan,
          terpakai_bulan_ini: statusLangganan.terpakai_bulan_ini,
          periode_bulan: statusLangganan.periode_bulan,
        });
    }

    const batasMb = statusLangganan.maks_ukuran_mb;
    if (berkas.size > batasMb * 1024 * 1024) {
      const saranUpgrade = !statusLangganan.is_premium && !statusLangganan.is_admin && premMaxMbEfektif > batasMb
        ? ` Upgrade ke paket Premium untuk batas ukuran berkas hingga ${premMaxMbEfektif} MB.`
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
        'Format Word 97-2003 (.doc) tidak didukung. Buka berkas di Word lalu '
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

    const rawAbaikanPustaka = req.body?.abaikan_daftar_pustaka ?? req.body?.abaikanDaftarPustaka;
    const rawAbaikanKutipan = req.body?.abaikan_kutipan ?? req.body?.abaikanKutipan;
    const abaikanDaftarPustaka = rawAbaikanPustaka === undefined || rawAbaikanPustaka === null || rawAbaikanPustaka === ''
      ? true
      : keBoolean(rawAbaikanPustaka);
    const abaikanKutipan = rawAbaikanKutipan === undefined || rawAbaikanKutipan === null || rawAbaikanKutipan === ''
      ? true
      : keBoolean(rawAbaikanKutipan);

    const ekstraksi = await extractorService.ekstraksiTeksDokumen(
      berkas.path,
      berkas.mimetype,
      berkas.originalname,
    );
    console.log(`[ekstraksi] ${berkas.originalname}: format=${ekstraksi.format}, `
      + `${ekstraksi.kata} kata, ${ekstraksi.karakter} karakter`
      + (ekstraksi.halaman ? `, ${ekstraksi.halaman} halaman` : ''));

    return {
      berkas,
      akun,
      statusLangganan,
      meta: {
        nim,
        nama: nama || 'Tidak disebutkan',
        judul,
        jenis_dokumen: jenisDokumen,
      },
      opsiFilter: { abaikanDaftarPustaka, abaikanKutipan },
      ekstraksi,
    };
  }

  /**
   * Menjalankan analisis LLM, korpus internal (non-blocking async), dan referensi eksternal,
   * lalu menyimpan ke DB & mencatat kuota hanya bila seluruh analisis berhasil.
   */
  async function jalankanAnalisisLengkap(konteks, onProgress = null) {
    const { berkas, akun, statusLangganan, meta, opsiFilter, ekstraksi } = konteks;
    const { abaikanDaftarPustaka, abaikanKutipan } = opsiFilter;
    const waktuProses = new Date();
    const resultId = buatIdHasil(waktuProses);
    const lapor = async (patch) => {
      if (typeof onProgress === 'function') await onProgress(patch);
    };

    await lapor({
      status: 'analyzing',
      tahap: 'analyzing',
      progress: 35,
      pesan_status: 'Menganalisis dokumen dengan AI/LLM…',
    });

    // Mulai pencarian referensi eksternal (Crossref/OpenAlex) secara non-blocking paralel dengan LLM
    const janjiReferensiEksternal = externalReferencesService
      ? externalReferencesService.cariReferensiEksternal({ judul: meta.judul, teks: ekstraksi.teks })
      : Promise.resolve(null);

    const { analisis, info } = await llmService.analisisDokumen(
      meta,
      ekstraksi,
      { pengguna: akun },
      opsiFilter,
      async (llmProg) => {
        const totalBag = Math.max(Number(llmProg.total_bagian) || 1, 1);
        const bagSaatIni = Math.min(Math.max(Number(llmProg.bagian_saat_ini) || 1, 1), totalBag);
        const pct = Math.min(75, 35 + Math.round(((bagSaatIni - 1) / totalBag) * 40));
        await lapor({
          status: 'analyzing',
          tahap: 'analyzing',
          progress: pct,
          bagian_saat_ini: bagSaatIni,
          total_bagian: totalBag,
          pesan_status: llmProg.pesan_status,
        });
      },
    );

    const pengaturan = await aiConfigService.konfigLlm();

    let analisisAkhir = analisis;
    let teksKorpusSimpan = null;
    let engineLabel = info.label;

    if (corpusSimilarityService) {
      await lapor({
        status: 'corpus',
        tahap: 'corpus',
        progress: 80,
        pesan_status: 'Membandingkan dokumen dengan korpus internal…',
      });

      const jalankanKorpus = typeof corpusSimilarityService.analisisKemiripanKorpusAsync === 'function'
        ? corpusSimilarityService.analisisKemiripanKorpusAsync
        : corpusSimilarityService.analisisKemiripanKorpus;

      const hasilKorpus = await jalankanKorpus({
        teks: ekstraksi.teks,
        userId: akun.id || null,
        userEmail: akun.email || null,
        excludeDokumenId: resultId,
        abaikanDaftarPustaka,
        abaikanKutipan,
      });

      const { analisisGabungan, ringkasanKorpus } = corpusSimilarityService.gabungkanDenganAnalisisLlm({
        analisis,
        corpus: hasilKorpus,
        klasifikasiFn: (skor) => aiConfigService.klasifikasiDariAmbang(
          skor,
          pengaturan.ambangTinggi,
          pengaturan.ambangSedang,
        ),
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

    await lapor({
      status: 'corpus',
      tahap: 'finalizing',
      progress: 92,
      pesan_status: 'Menyusun laporan hasil & referensi akademik…',
    });

    const referensiEksternal = await janjiReferensiEksternal;

    console.log(`[analisis] ${engineLabel} | skor ${analisisAkhir.overall_similarity_score}% `
      + `(${analisisAkhir.classification_level}) | ${analisisAkhir.flagged_passages.length} temuan `
      + `| ${info.durasi_ms} ms${info.peringatan ? ` | peringatan: ${info.peringatan}` : ''}`);

    const riwayatTersimpan = Boolean(pengaturan.simpanRiwayat);

    const rekaman = {
      ...analisisAkhir,
      id: resultId,
      created_at: waktuProses.toISOString(),
      riwayat_tersimpan: riwayatTersimpan,
      analysis_engine: engineLabel,
      filter_pengecualian: (analisisAkhir.corpus_similarity && analisisAkhir.corpus_similarity.filter_pengecualian)
        || {
          abaikan_daftar_pustaka: abaikanDaftarPustaka,
          abaikan_kutipan: abaikanKutipan,
          daftar_pustaka_dipangkas: false,
          jumlah_kutipan_dihapus: 0,
        },
      external_references: referensiEksternal,
      llm: {
        mode: info.mode,
        model: info.model,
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
        nama_tersimpan: riwayatTersimpan ? berkas.filename : null,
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

    if (riwayatTersimpan) {
      await db.insertResult(teksKorpusSimpan ? { ...rekaman, _corpus_teks: teksKorpusSimpan } : rekaman);
      // Simpan salinan biner berkas di DB blob untuk berkas <= 5 MB atau pada Postgres/Vercel
      // agar berkas asli tetap dapat diunduh lintas-instance serverless.
      if (
        typeof db.saveFileBlob === 'function'
        && (db.driver === 'postgres' || config.IS_VERCEL || berkas.size <= 5 * 1024 * 1024)
      ) {
        try {
          const konten = await fs.promises.readFile(berkas.path);
          await db.saveFileBlob({
            kategori: 'document',
            nama_tersimpan: berkas.filename,
            mime_type: berkas.mimetype,
            ukuran_byte: berkas.size,
            konten,
            created_at: rekaman.created_at,
          });
        } catch (err) {
          console.warn('[simpan] Gagal menyimpan blob berkas ke database:', err?.message || err);
        }
      }
    } else {
      await hapusBerkas(berkas);
      console.log('[simpan] simpanRiwayat=false -> hasil tidak dimasukkan ke riwayat dan berkas sementara dihapus.');
    }

    if (akun && akun.id) {
      await db.recordQuotaUsage(akun.id, rekaman.id, statusLangganan.periode_bulan, rekaman.created_at);
    }

    return rekaman;
  }

  async function perbaruiJobAman(jobId, patch) {
    try {
      await db.updateJob(jobId, patch);
    } catch {
      /* DB mungkin sudah ditutup saat shutdown */
    }
  }

  async function tanganiUnggahAsync(req, res, next) {
    // Di lingkungan serverless (Vercel), proses background pasca-respons (setImmediate)
    // akan dibekukan setelah 202 dikirim. Otomatis jalankan secara sinkron agar tidak gagal.
    if (config.IS_VERCEL) {
      return tanganiUnggahSinkron(req, res, next);
    }

    const berkas = (req.files && req.files[0]) || null;

    try {
      const konteks = await validasiDanEkstrakUnggahan(req, berkas);
      const jobId = buatIdJob(new Date());

      await db.createJob({
        id: jobId,
        user_id: konteks.akun.id,
        status: 'queued',
        progress: 20,
        tahap: 'extracting',
        pesan_status: 'Berkas berhasil divalidasi & diekstraksi. Memulai analisis AI…',
      });

      setImmediate(async () => {
        try {
          const rekaman = await jalankanAnalisisLengkap(konteks, async (patch) => {
            await perbaruiJobAman(jobId, patch);
          });
          await perbaruiJobAman(jobId, {
            status: 'completed',
            tahap: 'completed',
            progress: 100,
            pesan_status: 'Analisis selesai.',
            result_id: rekaman.id,
            result: rekaman,
            waktu_selesai: new Date().toISOString(),
          });
        } catch (err) {
          await hapusBerkas(berkas);
          const statusCode = err instanceof AppError ? err.statusCode : 500;
          await perbaruiJobAman(jobId, {
            status: 'failed',
            tahap: 'failed',
            progress: 100,
            pesan_status: err instanceof AppError ? err.message : 'Analisis dokumen gagal diproses.',
            error_status: statusCode,
            error_message: err instanceof AppError
              ? err.message
              : 'Terjadi kesalahan saat menganalisis dokumen.',
            error_detail: err instanceof AppError ? (err.detail || null) : null,
            waktu_selesai: new Date().toISOString(),
          });
        }
      });

      return res.status(202).json({
        status: 'accepted',
        job_id: jobId,
        job_status: 'queued',
        progress: 20,
        message: 'Dokumen diterima dan sedang diproses di latar belakang.',
        poll_url: `/api/jobs/${encodeURIComponent(jobId)}`,
      });
    } catch (err) {
      await hapusBerkas(berkas);
      return next(err);
    }
  }

  async function tanganiUnggahSinkron(req, res, next) {
    const berkas = (req.files && req.files[0]) || null;

    try {
      const konteks = await validasiDanEkstrakUnggahan(req, berkas);
      const rekaman = await jalankanAnalisisLengkap(konteks);
      return res.status(201).json(sanitasiRekamanPublik(rekaman));
    } catch (err) {
      await hapusBerkas(berkas);
      return next(err);
    }
  }

  async function tanganiUnggah(req, res, next) {
    const modeAsync = !config.IS_VERCEL
      && String(req.query?.async || req.body?.async || '').trim().toLowerCase() === 'true';
    if (modeAsync) {
      return tanganiUnggahAsync(req, res, next);
    }

    return tanganiUnggahSinkron(req, res, next);
  }

  /* ------------------------- POST /api/upload ------------------------------ */
  router.post('/upload/async', wajibLogin, uploadLimiter, terimaBerkas, tanganiUnggahAsync);
  router.post('/upload', wajibLogin, uploadLimiter, terimaBerkas, tanganiUnggah);
  router.post('/documents', wajibLogin, uploadLimiter, terimaBerkas, tanganiUnggah);
  router.post('/documents/analyze', wajibLogin, uploadLimiter, terimaBerkas, tanganiUnggah);

  /* ------------------------- GET /api/jobs/:id ----------------------------- */
  router.get('/jobs/:id', wajibLogin, async (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      const job = await db.findJobById(id);

      if (!job) {
        return next(new AppError(404, `Job analisis dengan id "${id}" tidak ditemukan.`));
      }
      if (job.user_id !== req.pengguna.id && req.pengguna.peran !== config.PERAN_ADMIN) {
        return next(new AppError(403, 'Akses ditolak: job analisis ini milik akun lain.', { id }));
      }

      return res.json({
        status: 'success',
        job: job.result ? { ...job, result: sanitasiRekamanPublik(job.result) } : job,
      });
    } catch (err) {
      return next(err);
    }
  });

  /* ---------------------- GET /api/history & /api/results ------------------ */
  async function tanganiDaftarRiwayat(req, res, next) {
    try {
      const { total, limit, offset, data } = await db.queryResults(req.query, req.pengguna);
      const summary = await db.getHistorySummary({}, req.pengguna);
      res.set('X-Total-Count', String(total));
      return res.json({
        status: 'success',
        total,
        count: data.length,
        limit,
        offset,
        ringkasan: {
          total: summary.total,
          rata_rata_skor: summary.rata_rata_skor,
          tinggi: summary.ringkasan_klasifikasi.Tinggi,
          sedang: summary.ringkasan_klasifikasi.Sedang,
          rendah: summary.ringkasan_klasifikasi.Rendah,
        },
        data: data.map(sanitasiRekamanPublik),
      });
    } catch (err) {
      return next(err);
    }
  }

  router.get('/history', wajibLogin, tanganiDaftarRiwayat);
  router.get('/results', wajibLogin, tanganiDaftarRiwayat);

  /* --------------------------- GET /api/results/:id ------------------------ */
  router.get('/results/:id', wajibLogin, async (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      const rekaman = await db.findResultById(id);

      if (!rekaman) {
        return next(new AppError(404, `Hasil analisis dengan id "${id}" tidak ditemukan.`));
      }
      if (!bolehAksesRekaman(req.pengguna, rekaman)) {
        return next(new AppError(403, 'Akses ditolak: hasil analisis ini milik akun lain.', { id }));
      }
      return res.json(sanitasiRekamanPublik(rekaman));
    } catch (err) {
      return next(err);
    }
  });

  /* ------------------------ GET /api/results/:id/text ---------------------- */
  router.get('/results/:id/text', wajibLogin, async (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      const rekaman = await db.findResultById(id);

      if (!rekaman) {
        return next(new AppError(404, `Hasil analisis dengan id "${id}" tidak ditemukan.`));
      }
      if (!bolehAksesRekaman(req.pengguna, rekaman)) {
        return next(new AppError(403, 'Akses ditolak: teks dokumen ini milik akun lain.', { id }));
      }

      const teksObj = await db.findResultTextById(rekaman.id);
      if (!teksObj || !teksObj.teks_lengkap) {
        return next(new AppError(404, 'Teks dokumen tidak tersedia untuk hasil analisis ini.'));
      }

      const tampilSumber = (await aiConfigService.konfigLlm()).tampilSumber;
      const highlights = [];
      const seen = new Set();

      if (Array.isArray(rekaman.flagged_passages)) {
        rekaman.flagged_passages.forEach((p, idx) => {
          const text = String(p?.text || '').trim();
          if (!text || seen.has(text.toLowerCase())) return;
          seen.add(text.toLowerCase());
          highlights.push({
            id: `fp-${idx}`,
            text,
            similarity_percentage: Number(p?.similarity_percentage) || 0,
            source_reference: tampilSumber ? (p?.source_reference || null) : null,
            origin: 'flagged',
          });
        });
      }

      const cocokKorpus = rekaman.corpus_similarity?.dokumen_cocok;
      if (Array.isArray(cocokKorpus)) {
        cocokKorpus.forEach((doc, dIdx) => {
          const labelDok = tampilSumber
            ? `Dokumen Internal: "${doc.judul}" (${doc.dokumen_id})`
            : 'Dokumen Internal (Sumber Disembunyikan)';
          (doc.kutipan_cocok || []).forEach((q, qIdx) => {
            const text = String(q?.text || '').trim();
            if (!text || seen.has(text.toLowerCase())) return;
            seen.add(text.toLowerCase());
            highlights.push({
              id: `cp-${dIdx}-${qIdx}`,
              text,
              similarity_percentage: Number(q?.similarity_percentage) || 0,
              source_reference: labelDok,
              tipe: q?.tipe || 'leksikal',
              origin: 'corpus',
            });
          });
        });
      }

      return res.json({
        status: 'success',
        id: rekaman.id,
        teks_lengkap: teksObj.teks_lengkap,
        teks_penuh_tersedia: teksObj.teks_penuh_tersedia,
        jumlah_kata: teksObj.jumlah_kata,
        highlights,
      });
    } catch (err) {
      return next(err);
    }
  });

  /* ------------------------ GET /api/results/:id/file ---------------------- */
  router.get('/results/:id/file', wajibLogin, async (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      const rekaman = await db.findResultById(id);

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

      const namaAsli = (rekaman.berkas && rekaman.berkas.nama_asli) || namaTersimpan;
      const jalur = path.join(config.UPLOAD_DIR, namaTersimpan);
      if (fs.existsSync(jalur)) {
        return res.download(jalur, namaAsli);
      }

      const blob = typeof db.getFileBlob === 'function'
        ? await db.getFileBlob('document', namaTersimpan)
        : null;
      if (blob && blob.konten) {
        res.type(blob.mime_type || rekaman.berkas.mime_type || 'application/octet-stream');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${encodeURIComponent(namaAsli)}"`,
        );
        return res.send(blob.konten);
      }

      return next(new AppError(404, 'Berkas fisik tidak ditemukan di penyimpanan server.'));
    } catch (err) {
      return next(err);
    }
  });

  /* -------------------------- DELETE /api/results/:id ---------------------- */
  router.delete('/results/:id', wajibLogin, async (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      const rekaman = await db.findResultById(id);

      if (!rekaman) {
        return next(new AppError(404, `Hasil analisis dengan id "${id}" tidak ditemukan.`));
      }
      if (!bolehAksesRekaman(req.pengguna, rekaman)) {
        return next(new AppError(403, 'Akses ditolak: hasil analisis ini milik akun lain.', { id }));
      }

      const dihapus = await db.deleteResultById(rekaman.id);
      if (corpusSimilarityService && typeof corpusSimilarityService.invalidateCache === 'function') {
        corpusSimilarityService.invalidateCache(rekaman.id);
      }
      if (dihapus && dihapus.berkas && dihapus.berkas.nama_tersimpan) {
        const namaFile = path.basename(dihapus.berkas.nama_tersimpan);
        const jalur = path.join(config.UPLOAD_DIR, namaFile);
        fs.promises.unlink(jalur).catch(() => { /* berkas sudah tidak ada */ });
        if (typeof db.deleteFileBlob === 'function') {
          await db.deleteFileBlob('document', namaFile);
        }
      }

      return res.json({ status: 'success', message: `Hasil analisis ${id} dihapus.`, id: rekaman.id });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createDocumentsRouter };
