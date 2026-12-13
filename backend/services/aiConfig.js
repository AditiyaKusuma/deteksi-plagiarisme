'use strict';

const { AppError } = require('../utils/errors');
const { samarkanKunci } = require('../utils/security');
const { ambilField, keAngka, batasiAngka, keBoolean } = require('../utils/helpers');

function isLoopbackEndpoint(url) {
  const raw = String(url || '').trim();
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    const host = String(parsed.hostname || '').toLowerCase();
    return (
      host === 'localhost'
      || host === '127.0.0.1'
      || host === '0.0.0.0'
      || host === '::1'
      || host === '[::1]'
      || host.endsWith('.localhost')
      || /^127\./.test(host)
    );
  } catch {
    return /(?:^|\/\/|@)(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?)(?::|\/|$)/i.test(raw);
  }
}

function createAiConfigService({ config, db }) {
  function konfigAiBawaan() {
    return {
      aktif: false,
      penyedia: config.providerAktif(),
      model: config.LLM_MODEL_NAME,
      endpoint: config.LLM_BASE_URL,
      apiKey: '',
      suhu: config.LLM_TEMPERATURE,
      maxToken: 4096,
      timeout: batasiAngka(Math.round(config.LLM_TIMEOUT_MS / 1000), 5, 120),
      ambangTinggi: 50,
      ambangSedang: 20,
      maksUkuran: config.MAKS_UKURAN_BAWAAN_MB,
      simpanRiwayat: true,
      tampilSumber: true,
      koreksiOtomatis: false,
      diperbarui: null,
      diperbarui_oleh: null,
    };
  }

  let lastKnownThresholds = { ambangTinggi: 50, ambangSedang: 20 };

  function klasifikasiDariAmbang(skor, ambangTinggi = 50, ambangSedang = 20) {
    if (skor >= ambangTinggi) return 'Tinggi';
    if (skor >= ambangSedang) return 'Sedang';
    return 'Rendah';
  }

  async function muatKonfig() {
    const tersimpan = await db.getAiConfig();
    if (!tersimpan) return { tersimpan: false, data: konfigAiBawaan() };
    return { tersimpan: true, data: { ...konfigAiBawaan(), ...tersimpan } };
  }

  async function panelAiTersimpan() {
    return Boolean(await db.hasAiConfig());
  }

  async function penyediaEfektif() {
    const { tersimpan, data } = await muatKonfig();
    const pilihan = tersimpan ? String(data.penyedia || '').toLowerCase() : '';
    if (config.PENYEDIA_AI.includes(pilihan)) {
      if (pilihan === 'gemini') return 'gemini';
      if (pilihan === 'anthropic') return 'anthropic';
      return 'openai';
    }
    return config.providerAktif();
  }

  async function konfigLlm() {
    const { tersimpan: dariPanel, data: konfigAi } = await muatKonfig();
    const penyedia = await penyediaEfektif();
    const penyediaPanel = dariPanel ? String(konfigAi.penyedia || '').toLowerCase() : '';
    const timeoutDetik = batasiAngka(keAngka(konfigAi.timeout, config.LLM_TIMEOUT_MS / 1000), 5, 120);
    const endpoint = String(konfigAi.endpoint || config.LLM_BASE_URL).trim().replace(/\/+$/, '') || config.LLM_BASE_URL;
    const ambangTinggi = batasiAngka(keAngka(konfigAi.ambangTinggi, 50), 1, 100);
    const ambangSedang = batasiAngka(keAngka(konfigAi.ambangSedang, 20), 0, 100);
    lastKnownThresholds = { ambangTinggi, ambangSedang };

    const maksUkuranPanel = batasiAngka(
      keAngka(konfigAi.maksUkuran, config.MAKS_UKURAN_BAWAAN_MB),
      1,
      config.MAKS_UKURAN_MB,
    );
    const maksUkuranMb = config.IS_VERCEL
      ? Math.min(maksUkuranPanel, config.EFFECTIVE_MAX_FILE_MB || config.VERCEL_MAX_FILE_MB || 4)
      : maksUkuranPanel;

    return {
      aktif: dariPanel ? konfigAi.aktif === true : true,
      dariPanel,
      penyedia,
      butuhKunci: penyediaPanel !== 'ollama',
      model: String(konfigAi.model || config.LLM_MODEL_NAME).trim() || config.LLM_MODEL_NAME,
      endpoint,
      endpointLoopbackDiVercel: Boolean(config.IS_VERCEL && isLoopbackEndpoint(endpoint)),
      apiKey: String(konfigAi.apiKey || '').trim() || config.LLM_API_KEY,
      suhu: batasiAngka(keAngka(konfigAi.suhu, config.LLM_TEMPERATURE), 0, 1),
      maxToken: batasiAngka(keAngka(konfigAi.maxToken, 4096), 256, 32000),
      timeoutDetik,
      timeoutMs: Math.round(timeoutDetik * 1000),
      ambangTinggi,
      ambangSedang,
      maksUkuranMb,
      simpanRiwayat: konfigAi.simpanRiwayat !== false,
      tampilSumber: konfigAi.tampilSumber !== false,
      koreksiOtomatis: konfigAi.koreksiOtomatis === true,
    };
  }

  async function llmSiap() {
    const k = await konfigLlm();
    return k.aktif && !k.endpointLoopbackDiVercel && (!k.butuhKunci || k.apiKey.length > 0);
  }

  async function hostLLM() {
    const endpoint = (await konfigLlm()).endpoint;
    try {
      return new URL(endpoint).host;
    } catch {
      return endpoint;
    }
  }

  async function klasifikasiIndikasi(skor) {
    const ambang = await konfigLlm();
    return klasifikasiDariAmbang(skor, ambang.ambangTinggi, ambang.ambangSedang);
  }

  function klasifikasiIndikasiSync(skor) {
    return klasifikasiDariAmbang(skor, lastKnownThresholds.ambangTinggi, lastKnownThresholds.ambangSedang);
  }

  async function publikKonfigAi() {
    const { data: konfigAi } = await muatKonfig();
    return {
      aktif: konfigAi.aktif,
      penyedia: konfigAi.penyedia,
      model: konfigAi.model,
      endpoint: konfigAi.endpoint,
      apiKey: samarkanKunci(konfigAi.apiKey),
      apiKey_tersimpan: String(konfigAi.apiKey || '').length > 0,
      suhu: konfigAi.suhu,
      maxToken: konfigAi.maxToken,
      timeout: konfigAi.timeout,
      ambangTinggi: konfigAi.ambangTinggi,
      ambangSedang: konfigAi.ambangSedang,
      maksUkuran: konfigAi.maksUkuran,
      simpanRiwayat: konfigAi.simpanRiwayat !== false,
      tampilSumber: konfigAi.tampilSumber !== false,
      koreksiOtomatis: konfigAi.koreksiOtomatis === true,
      diperbarui: konfigAi.diperbarui || null,
      diperbarui_oleh: konfigAi.diperbarui_oleh || null,
    };
  }

  function angkaKonfig(nilai, bawaan, min, max, nama) {
    if (nilai === undefined || nilai === null || nilai === '') return bawaan;
    const angka = Number(nilai);
    if (!Number.isFinite(angka)) {
      throw new AppError(400, `Field "${nama}" harus berupa angka.`, { field: nama });
    }
    if (angka < min || angka > max) {
      throw new AppError(400, `Field "${nama}" harus berada pada rentang ${min}-${max}.`, {
        field: nama,
        nilai: angka,
      });
    }
    return angka;
  }

  function booleanKonfig(nilai, bawaan) {
    if (nilai === undefined || nilai === null || nilai === '') return bawaan;
    return keBoolean(nilai);
  }

  async function updateKonfigAi(body, actorEmail) {
    const { data: saatIni } = await muatKonfig();
    const baru = { ...saatIni };

    baru.aktif = booleanKonfig(body.aktif, baru.aktif);

    const penyedia = ambilField(body, 'penyedia', 'provider').toLowerCase();
    if (penyedia) {
      if (!config.PENYEDIA_AI.includes(penyedia)) {
        throw new AppError(400, `Field "penyedia" harus salah satu dari: ${config.PENYEDIA_AI.join(', ')}.`, {
          field: 'penyedia',
        });
      }
      baru.penyedia = penyedia;
    }

    const model = ambilField(body, 'model', 'model_name', 'nama_model');
    if (body.model !== undefined || body.model_name !== undefined || body.nama_model !== undefined) {
      if (model.length < 2 || model.length > 80) {
        throw new AppError(400, 'Field "model" wajib diisi, 2-80 karakter.', { field: 'model' });
      }
      baru.model = model;
    }

    const endpoint = ambilField(body, 'endpoint', 'base_url', 'alamat_api');
    if (endpoint) {
      if (!/^https?:\/\/[^\s]+$/i.test(endpoint)) {
        throw new AppError(400, 'Field "endpoint" harus berupa URL http/https yang sah.', {
          field: 'endpoint',
        });
      }
      baru.endpoint = endpoint.replace(/\/+$/, '');
    }

    if (config.IS_VERCEL && isLoopbackEndpoint(baru.endpoint)) {
      throw new AppError(
        400,
        'Endpoint lokal (localhost/127.0.0.1) tidak dapat dijangkau dari server serverless Vercel. '
        + 'Gunakan penyedia LLM cloud seperti Google Gemini, OpenAI, atau Groq.',
        { field: 'endpoint' },
      );
    }

    const adaApiKey = body.apiKey !== undefined || body.api_key !== undefined;
    const nilaiApiKey = body.apiKey !== undefined ? body.apiKey : body.api_key;
    if (adaApiKey) {
      if (nilaiApiKey === null) {
        baru.apiKey = '';
      } else {
        const bersih = String(nilaiApiKey).trim();
        const tersamar = bersih.startsWith('*');
        if (bersih && !tersamar) {
          if (bersih.length < 8) {
            throw new AppError(400, 'Field "apiKey" minimal 8 karakter.', { field: 'apiKey' });
          }
          baru.apiKey = bersih;
        }
      }
    }

    if (baru.aktif && !String(baru.apiKey || '').length && !config.LLM_API_KEY
        && baru.penyedia !== 'ollama') {
      throw new AppError(400, 'Kunci API wajib diisi sebelum layanan AI diaktifkan.', {
        field: 'apiKey',
        penyedia: baru.penyedia,
      });
    }

    baru.suhu = angkaKonfig(body.suhu !== undefined ? body.suhu : body.temperature, baru.suhu, 0, 1, 'suhu');
    baru.maxToken = angkaKonfig(body.maxToken !== undefined ? body.maxToken : body.max_token, baru.maxToken, 256, 32000, 'maxToken');
    baru.timeout = angkaKonfig(body.timeout, baru.timeout, 5, 120, 'timeout');
    baru.ambangTinggi = angkaKonfig(body.ambangTinggi !== undefined ? body.ambangTinggi : body.ambang_tinggi, baru.ambangTinggi, 0, 100, 'ambangTinggi');
    baru.ambangSedang = angkaKonfig(body.ambangSedang !== undefined ? body.ambangSedang : body.ambang_sedang, baru.ambangSedang, 0, 100, 'ambangSedang');
    baru.maksUkuran = angkaKonfig(body.maksUkuran !== undefined ? body.maksUkuran : body.maks_ukuran, baru.maksUkuran, 1, config.MAKS_UKURAN_MB, 'maksUkuran');

    if (baru.ambangTinggi <= baru.ambangSedang) {
      throw new AppError(400, 'Ambang "Tinggi" harus lebih besar daripada ambang "Sedang".', {
        ambangTinggi: baru.ambangTinggi,
        ambangSedang: baru.ambangSedang,
      });
    }

    baru.simpanRiwayat = booleanKonfig(
      body.simpanRiwayat !== undefined ? body.simpanRiwayat : body.simpan_riwayat,
      baru.simpanRiwayat,
    );
    baru.tampilSumber = booleanKonfig(
      body.tampilSumber !== undefined ? body.tampilSumber : body.tampil_sumber,
      baru.tampilSumber,
    );
    baru.koreksiOtomatis = booleanKonfig(
      body.koreksiOtomatis !== undefined ? body.koreksiOtomatis : body.koreksi_otomatis,
      baru.koreksiOtomatis,
    );

    baru.diperbarui = new Date().toISOString();
    baru.diperbarui_oleh = actorEmail;

    await db.saveAiConfig(baru);
    lastKnownThresholds = {
      ambangTinggi: baru.ambangTinggi,
      ambangSedang: baru.ambangSedang,
    };
    return publikKonfigAi();
  }

  return {
    konfigAiBawaan,
    panelAiTersimpan,
    penyediaEfektif,
    konfigLlm,
    llmSiap,
    hostLLM,
    klasifikasiIndikasi,
    klasifikasiIndikasiSync,
    klasifikasiDariAmbang,
    publikKonfigAi,
    updateKonfigAi,
  };
}

module.exports = { createAiConfigService, isLoopbackEndpoint };
