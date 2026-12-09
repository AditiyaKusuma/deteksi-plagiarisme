'use strict';

const { AppError } = require('../utils/errors');
const { keAngka, batasiAngka, keBoolean, kunciLonggar, jedaMs } = require('../utils/helpers');

const PROMPT_SISTEM_INTI = 'Anda adalah sistem penguji orisinalitas dokumen akademik '
  + 'proposal dan laporan TA. Tugas Anda adalah menganalisis teks yang diberikan, '
  + 'mengidentifikasi indikasi kemiripan/plagiarisme, memeriksa kelengkapan struktur bab, '
  + 'dan mengembalikan keluaran STRICTLY dalam format JSON tanpa teks tambahan di luar JSON.';

const CONTOH_KUTIPAN = {
  text: 'Pengembangan aplikasi deteksi plagiarisme menggunakan kecerdasan buatan berbasis Large Language Model...',
  similarity_percentage: 85,
  source_reference: "Repository TA 2024 - 'Deteksi Plagiat Teks Menggunakan LLM'",
};

function createLlmService({ config, aiConfigService, extractorService }) {
  function daftarStruktur(jenisDokumen) {
    if (typeof config.strukturUntukJenis === 'function') {
      return config.strukturUntukJenis(jenisDokumen);
    }
    return Array.isArray(config.STRUKTUR_DOKUMEN) ? [...config.STRUKTUR_DOKUMEN] : [];
  }

  function skemaKeluaranUntuk(jenisDokumen) {
    const structure_analysis = {};
    daftarStruktur(jenisDokumen).forEach((bagian) => {
      structure_analysis[bagian] = 'boolean';
    });
    return {
      overall_similarity_score: 'number 0-100',
      classification_level: '"Rendah" | "Sedang" | "Tinggi"',
      structure_analysis,
      flagged_passages: [
        {
          text: 'string (kutipan persis dari dokumen, maksimal 300 karakter)',
          similarity_percentage: 'number 0-100',
          source_reference: 'string (perkiraan sumber/referensi)',
        },
      ],
    };
  }

  function alamatOpenAI(k) {
    // Bila pengguna sempat menyimpan endpoint Ollama lama (/api/generate), arahkan
    // ke endpoint kompatibel OpenAI (/v1/chat/completions).
    const endpoint = /\/api\/generate$/i.test(k.endpoint)
      ? k.endpoint.replace(/\/api\/generate$/i, '/v1/chat/completions')
      : k.endpoint;
    return /\/chat\/completions$/i.test(endpoint) ? endpoint : `${endpoint}/chat/completions`;
  }

  function alamatGemini(k) {
    const dasar = /\/models$/i.test(k.endpoint) ? k.endpoint.replace(/\/models$/i, '') : k.endpoint;
    return `${dasar}/models/${encodeURIComponent(k.model)}:generateContent`;
  }

  function alamatAnthropic(k) {
    return /\/messages$/i.test(k.endpoint) ? k.endpoint : `${k.endpoint}/messages`;
  }

  function promptSistem(jenisDokumen = 'Proposal Tugas Akhir', opsiFilter = {}) {
    const k = aiConfigService.konfigLlm();
    const aturanTambahan = [];
    if (opsiFilter.abaikanDaftarPustaka) {
      aturanTambahan.push(
        '- Abaikan isi bagian Daftar Pustaka / Referensi saat menilai skor kemiripan plagiarisme '
        + '(jangan tandai entri daftar pustaka di flagged_passages), tetapi tetap periksa keberadaan '
        + 'heading "Daftar Pustaka" pada structure_analysis.',
      );
    }
    if (opsiFilter.abaikanKutipan) {
      aturanTambahan.push(
        '- Abaikan kutipan langsung di dalam tanda petik ("..." atau “...”) saat menilai skor kemiripan plagiarisme.',
      );
    }

    return [
      PROMPT_SISTEM_INTI,
      '',
      'SKEMA JSON YANG WAJIB DIIKUTI (nama kunci sama persis, tanpa kunci tambahan):',
      JSON.stringify(skemaKeluaranUntuk(jenisDokumen), null, 2),
      '',
      'ATURAN',
      '- Balas HANYA satu objek JSON valid: tanpa penjelasan, tanpa markdown, tanpa pagar kode.',
      '- overall_similarity_score: bilangan 0-100 (persentase kemiripan keseluruhan).',
      `- classification_level: "Rendah" bila skor < ${k.ambangSedang}, `
        + `"Sedang" bila ${k.ambangSedang}-${k.ambangTinggi - 1}, `
        + `"Tinggi" bila >= ${k.ambangTinggi}.`,
      '- structure_analysis: bernilai boolean; true hanya bila bagian itu benar-benar ada di dokumen.',
      '- flagged_passages: maksimal 10 temuan, diurutkan dari persentase terbesar.',
      '- Isi "text" dengan kutipan PERSIS dari dokumen, bukan karangan (maksimal 300 karakter).',
      '- Bila tidak ada indikasi kemiripan, kirim flagged_passages sebagai array kosong.',
      ...aturanTambahan,
      '- Seluruh isi balasan memakai bahasa Indonesia.',
    ].join('\n');
  }

  function susunPromptAnalisis(meta, teks, infoPanjang, opsiFilter = {}) {
    return {
      system: promptSistem(meta.jenis_dokumen, opsiFilter),
      user: [
        'DATA DOKUMEN',
        `- NIM            : ${meta.nim}`,
        `- Nama Mahasiswa : ${meta.nama}`,
        `- Judul          : ${meta.judul}`,
        `- Jenis Dokumen  : ${meta.jenis_dokumen}`,
        `- Jumlah Kata    : ${infoPanjang.totalKata}`
          + (infoPanjang.dipotong ? ' (hanya sebagian awal yang dikirim)' : '')
          + (infoPanjang.bagian
            ? ` (bagian ${infoPanjang.bagian.nomor} dari ${infoPanjang.bagian.jumlah})`
            : ''),
        '',
        'TEKS DOKUMEN',
        '"""',
        teks,
        '"""',
        '',
        'Analisis dokumen di atas, lalu balas dengan satu objek JSON sesuai skema.',
      ].join('\n'),
    };
  }

  function siapkanTeksUntukLLM(teks) {
    const kata = String(teks || '').split(/\s+/).filter(Boolean);
    if (kata.length <= config.LLM_MAX_KATA) {
      return { teks: kata.join(' '), dipotong: false, kataTerkirim: kata.length };
    }
    return {
      teks: `${kata.slice(0, config.LLM_MAX_KATA).join(' ')}\n`
        + `[...teks dipotong pada ${config.LLM_MAX_KATA} kata pertama dari total ${kata.length} kata...]`,
      dipotong: true,
      kataTerkirim: config.LLM_MAX_KATA,
    };
  }

  function ringkasGalatLLM(teksRespons) {
    try {
      const data = JSON.parse(teksRespons);
      const pesan = data && data.error && (data.error.message || data.error.type);
      if (pesan) return `Pesan penyedia: ${String(pesan).slice(0, 300)}`;
    } catch { /* bukan JSON */ }
    const potongan = String(teksRespons || '').trim().slice(0, 300);
    return potongan ? `Respons: ${potongan}` : '';
  }

  function galatDariPenyedia(status, teksRespons) {
    const saran = (status === 401 || status === 403)
      ? ' Periksa kembali kunci API pada panel "Pengaturan AI" atau LLM_API_KEY pada berkas .env.'
      : '';
    return new AppError(
      status === 400 ? 400 : 502,
      `Layanan LLM menolak permintaan (HTTP ${status}).${saran} ${ringkasGalatLLM(teksRespons)}`,
      { status_llm: status },
    );
  }

  async function panggilApiOpenAI(prompt, pakaiJsonMode, signal) {
    const k = aiConfigService.konfigLlm();
    const muatan = {
      model: k.model,
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
      temperature: k.suhu,
      max_tokens: k.maxToken,
    };
    if (pakaiJsonMode) muatan.response_format = { type: 'json_object' };

    const res = await fetch(alamatOpenAI(k), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${k.apiKey}`,
      },
      body: JSON.stringify(muatan),
      signal,
    });

    const isiRespons = await res.text();
    if (!res.ok) throw galatDariPenyedia(res.status, isiRespons);

    let data;
    try {
      data = JSON.parse(isiRespons);
    } catch {
      throw new AppError(502, 'Respons LLM bukan JSON yang valid.');
    }

    const isi = data && data.choices && data.choices[0]
      && data.choices[0].message && data.choices[0].message.content;

    if (!isi || !String(isi).trim()) {
      throw new AppError(502,
        'Respons LLM tidak memuat isi analisis (choices[0].message.content kosong).');
    }

    return {
      isi: String(isi),
      model: data.model || k.model,
      penggunaan: data.usage || null,
    };
  }

  async function panggilApiGemini(prompt, pakaiJsonMode, signal) {
    const k = aiConfigService.konfigLlm();
    const generationConfig = {
      temperature: k.suhu,
      maxOutputTokens: k.maxToken,
    };
    if (pakaiJsonMode) generationConfig.responseMimeType = 'application/json';

    const res = await fetch(alamatGemini(k), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'x-goog-api-key': k.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: prompt.system }] },
        contents: [{ role: 'user', parts: [{ text: prompt.user }] }],
        generationConfig,
      }),
      signal,
    });

    const isiRespons = await res.text();
    if (!res.ok) throw galatDariPenyedia(res.status, isiRespons);

    let data;
    try {
      data = JSON.parse(isiRespons);
    } catch {
      throw new AppError(502, 'Respons Gemini bukan JSON yang valid.');
    }

    const kandidat = data && Array.isArray(data.candidates) ? data.candidates[0] : null;
    const bagian = kandidat && kandidat.content && Array.isArray(kandidat.content.parts)
      ? kandidat.content.parts : [];
    const isi = bagian.map((p) => (p && p.text) || '').join('').trim();

    if (!isi) {
      const blokir = data && data.promptFeedback && data.promptFeedback.blockReason
        ? ` Permintaan diblokir oleh Gemini (${data.promptFeedback.blockReason}).`
        : '';
      throw new AppError(502, `Respons Gemini tidak memuat isi analisis.${blokir}`, {
        finish_reason: (kandidat && kandidat.finishReason) || null,
      });
    }

    const penggunaan = data.usageMetadata ? {
      prompt_tokens: data.usageMetadata.promptTokenCount ?? null,
      completion_tokens: data.usageMetadata.candidatesTokenCount ?? null,
      total_tokens: data.usageMetadata.totalTokenCount ?? null,
    } : null;

    return { isi, model: data.modelVersion || k.model, penggunaan };
  }

  async function panggilApiAnthropic(prompt, signal) {
    const k = aiConfigService.konfigLlm();
    const res = await fetch(alamatAnthropic(k), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'x-api-key': k.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: k.model,
        max_tokens: k.maxToken,
        temperature: k.suhu,
        system: prompt.system,
        messages: [{ role: 'user', content: prompt.user }],
      }),
      signal,
    });

    const isiRespons = await res.text();
    if (!res.ok) throw galatDariPenyedia(res.status, isiRespons);

    let data;
    try {
      data = JSON.parse(isiRespons);
    } catch {
      throw new AppError(502, 'Respons Anthropic bukan JSON yang valid.');
    }

    const blok = Array.isArray(data.content) ? data.content : [];
    const isi = blok.filter((b) => b && b.type === 'text').map((b) => b.text || '').join('').trim();
    if (!isi) {
      throw new AppError(502, 'Respons Anthropic tidak memuat isi analisis.');
    }

    const penggunaan = data.usage ? {
      prompt_tokens: data.usage.input_tokens ?? null,
      completion_tokens: data.usage.output_tokens ?? null,
      total_tokens: (Number(data.usage.input_tokens) || 0) + (Number(data.usage.output_tokens) || 0),
    } : null;

    return { isi, model: data.model || k.model, penggunaan };
  }

  async function kirimPermintaanLLM(prompt, pakaiJsonMode) {
    const k = aiConfigService.konfigLlm();
    const pengendali = new AbortController();
    const pewaktu = setTimeout(() => pengendali.abort(), k.timeoutMs);

    try {
      if (k.penyedia === 'gemini') {
        return await panggilApiGemini(prompt, pakaiJsonMode, pengendali.signal);
      }
      if (k.penyedia === 'anthropic') {
        return await panggilApiAnthropic(prompt, pengendali.signal);
      }
      return await panggilApiOpenAI(prompt, pakaiJsonMode, pengendali.signal);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err.name === 'AbortError') {
        throw new AppError(504, `Panggilan API LLM melebihi batas waktu ${k.timeoutMs} ms.`);
      }
      throw new AppError(502, `Gagal menghubungi layanan LLM di ${k.endpoint} (${err.message}).`);
    } finally {
      clearTimeout(pewaktu);
    }
  }

  async function panggilLLM(prompt) {
    let pakaiJsonMode = config.LLM_JSON_MODE !== 'off';
    const bolehUlang = config.LLM_JSON_MODE === 'auto';
    let percobaan = 0;
    let ulangSibuk = 0;

    for (;;) {
      percobaan += 1;
      try {
        const keluaran = await kirimPermintaanLLM(prompt, pakaiJsonMode);
        return { ...keluaran, json_mode: pakaiJsonMode, percobaan };
      } catch (err) {
        if (err instanceof AppError && err.statusCode === 400 && bolehUlang && pakaiJsonMode) {
          console.warn('[llm] JSON mode ditolak penyedia (HTTP 400); mencoba ulang tanpa JSON mode.');
          pakaiJsonMode = false;
          continue;
        }

        const statusPenyedia = err instanceof AppError
          ? (err.detail && err.detail.status_llm) || err.statusCode
          : null;
        const bisaDiulang = statusPenyedia === 429 || statusPenyedia === 500 || statusPenyedia === 503;
        if (bisaDiulang && ulangSibuk < 2) {
          ulangSibuk += 1;
          const jeda = ulangSibuk * 2000;
          console.warn(`[llm] penyedia membalas HTTP ${statusPenyedia}; mencoba lagi dalam ${jeda} ms (${ulangSibuk}/2).`);
          await jedaMs(jeda);
          continue;
        }

        throw err;
      }
    }
  }

  function uraiKeluaranLLM(teks) {
    let isi = String(teks || '').trim();
    if (!isi) throw new AppError(502, 'Keluaran LLM kosong.');

    const pagar = isi.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (pagar) isi = pagar[1].trim();

    try {
      return JSON.parse(isi);
    } catch { /* fallback substring */ }

    const awal = isi.indexOf('{');
    const akhir = isi.lastIndexOf('}');
    if (awal !== -1 && akhir > awal) {
      try {
        return JSON.parse(isi.slice(awal, akhir + 1));
      } catch { /* gagal */ }
    }

    throw new AppError(502, 'Keluaran LLM tidak dapat dibaca sebagai JSON terstruktur.', {
      cuplikan: isi.slice(0, 300),
    });
  }

  function normalisasiHasilLLM(mentah, jenisDokumen = 'Proposal Tugas Akhir') {
    if (!mentah || typeof mentah !== 'object' || Array.isArray(mentah)) {
      throw new AppError(502, 'Keluaran LLM bukan objek JSON.');
    }

    const nilaiSkor = mentah.overall_similarity_score !== undefined
      ? mentah.overall_similarity_score
      : (mentah.skor !== undefined ? mentah.skor : mentah.similarity_score);
    const skor = batasiAngka(keAngka(nilaiSkor), 0, 100);
    if (!Number.isFinite(skor)) {
      throw new AppError(502, 'Keluaran LLM tidak memuat "overall_similarity_score" berupa angka.');
    }

    const labelKlasifikasi = String(mentah.classification_level || mentah.klasifikasi || '')
      .trim().toLowerCase();
    const klasifikasi = ['Rendah', 'Sedang', 'Tinggi']
      .find((k) => k.toLowerCase() === labelKlasifikasi) || aiConfigService.klasifikasiIndikasi(skor);

    const mentahStruktur = mentah.structure_analysis || mentah.struktur || {};
    const petaStruktur = new Map();
    if (mentahStruktur && typeof mentahStruktur === 'object' && !Array.isArray(mentahStruktur)) {
      Object.keys(mentahStruktur).forEach((kunci) => {
        petaStruktur.set(kunciLonggar(kunci), keBoolean(mentahStruktur[kunci]));
      });
    }

    const structure_analysis = {};
    daftarStruktur(jenisDokumen).forEach((nama) => {
      const alias = config.ALIAS_STRUKTUR[nama] || [nama];
      const nilaiDitemukan = alias
        .map((a) => petaStruktur.get(kunciLonggar(a)))
        .filter((v) => v !== undefined);
      structure_analysis[nama] = nilaiDitemukan.length ? nilaiDitemukan.some(Boolean) : false;
    });

    const mentahTemuan = Array.isArray(mentah.flagged_passages)
      ? mentah.flagged_passages
      : (Array.isArray(mentah.temuan) ? mentah.temuan : []);

    const flagged_passages = mentahTemuan
      .filter((t) => t && typeof t === 'object')
      .map((t) => {
        const nilaiPersen = t.similarity_percentage !== undefined
          ? t.similarity_percentage
          : t.similarity;
        return {
          text: String(t.text || t.kutipan || t.teks || '').trim().slice(0, 500),
          similarity_percentage: Math.round(batasiAngka(keAngka(nilaiPersen, 0), 0, 100)),
          source_reference: String(t.source_reference || t.sumber || t.referensi
            || 'Tidak disebutkan').trim(),
        };
      })
      .filter((t) => t.text.length > 0)
      .slice(0, 25);

    return {
      status: 'success',
      overall_similarity_score: Math.round(skor),
      classification_level: klasifikasi,
      structure_analysis,
      flagged_passages,
    };
  }

  function bagianKurangLengkap(mentah, jenisDokumen = 'Proposal Tugas Akhir') {
    if (!mentah || typeof mentah !== 'object' || Array.isArray(mentah)) {
      return ['objek JSON'];
    }

    const kurang = [];
    const adaSkor = [mentah.overall_similarity_score, mentah.skor, mentah.similarity_score]
      .some((nilai) => nilai !== undefined && Number.isFinite(Number(nilai)));
    if (!adaSkor) kurang.push('overall_similarity_score');

    const mentahStruktur = mentah.structure_analysis || mentah.struktur;
    if (!mentahStruktur || typeof mentahStruktur !== 'object' || Array.isArray(mentahStruktur)) {
      kurang.push('structure_analysis');
    } else {
      const kunciAda = new Set(Object.keys(mentahStruktur).map(kunciLonggar));
      daftarStruktur(jenisDokumen).forEach((nama) => {
        const alias = config.ALIAS_STRUKTUR[nama] || [nama];
        if (!alias.some((a) => kunciAda.has(kunciLonggar(a)))) {
          kurang.push(`structure_analysis["${nama}"]`);
        }
      });
    }

    if (!Array.isArray(mentah.flagged_passages) && !Array.isArray(mentah.temuan)) {
      kurang.push('flagged_passages');
    }

    return kurang;
  }

  function pecahTeksMenjadiBagian(teks, targetKata) {
    const kata = String(teks || '').split(/\s+/).filter(Boolean);
    if (kata.length <= targetKata) return null;

    const jumlahBagian = Math.min(Math.ceil(kata.length / targetKata), config.MAKS_BAGIAN_ANALISIS);
    const bagian = [];

    for (let i = 0; i < jumlahBagian; i += 1) {
      const potong = kata.slice(i * targetKata, (i + 1) * targetKata);
      if (potong.length) {
        bagian.push({ teks: potong.join(' '), kata: potong.length, nomor: i + 1 });
      }
    }
    if (bagian.length < 2) return null;

    return {
      bagian,
      terpotong: kata.length > bagian.length * targetKata,
      totalKata: kata.length,
    };
  }

  function gabungHasilBagian(daftar, jenisDokumen = 'Proposal Tugas Akhir') {
    if (!daftar.length) {
      throw new AppError(502, 'Analisis bertahap tidak menghasilkan keluaran.');
    }
    if (daftar.length === 1) return daftar[0].hasil;

    const bobot = daftar.reduce((jumlah, d) => jumlah + d.kata, 0) || 1;
    const skor = Math.round(daftar.reduce(
      (jumlah, d) => jumlah + (d.hasil.overall_similarity_score * d.kata),
      0,
    ) / bobot);

    const structure_analysis = {};
    daftarStruktur(jenisDokumen).forEach((nama) => {
      structure_analysis[nama] = daftar.some((d) => d.hasil.structure_analysis[nama] === true);
    });

    const temuan = [];
    const terlihat = new Set();
    daftar.forEach((d) => {
      d.hasil.flagged_passages.forEach((t) => {
        const kunci = kunciLonggar(t.text).slice(0, 80);
        if (terlihat.has(kunci)) return;
        terlihat.add(kunci);
        temuan.push(t);
      });
    });
    temuan.sort((a, b) => b.similarity_percentage - a.similarity_percentage);

    return {
      status: 'success',
      overall_similarity_score: skor,
      classification_level: aiConfigService.klasifikasiIndikasi(skor),
      structure_analysis,
      flagged_passages: temuan.slice(0, 10),
    };
  }

  async function analisisDenganLLM(meta, ekstraksi, opsiFilter = {}, onProgress = null) {
    const k = aiConfigService.konfigLlm();
    const mulai = Date.now();
    const jenisDokumen = meta.jenis_dokumen || 'Proposal Tugas Akhir';

    const pecahan = pecahTeksMenjadiBagian(ekstraksi.teks, config.TARGET_KATA_BAGIAN);
    let rencana;
    if (pecahan) {
      rencana = pecahan.bagian;
    } else {
      const teksSiap = siapkanTeksUntukLLM(ekstraksi.teks);
      rencana = [{
        teks: teksSiap.teks,
        kata: teksSiap.kataTerkirim,
        nomor: 1,
        dipotong: teksSiap.dipotong,
      }];
    }

    const hasilBagian = [];
    const token = { prompt: 0, completion: 0, total: 0, ada: false };
    let percobaan = 0;
    let modelTerakhir = k.model;
    let jsonModeAktif = null;
    let koreksiDipakai = false;

    for (const b of rencana) {
      if (typeof onProgress === 'function') {
        onProgress({
          status: 'analyzing',
          tahap: 'analyzing',
          bagian_saat_ini: b.nomor,
          total_bagian: rencana.length,
          pesan_status: rencana.length > 1
            ? `Menganalisis bagian ${b.nomor} dari ${rencana.length} dengan AI…`
            : 'Menganalisis teks dokumen dengan AI/LLM…',
        });
      }

      const prompt = susunPromptAnalisis(meta, b.teks, {
        dipotong: Boolean(b.dipotong),
        totalKata: ekstraksi.kata,
        bagian: pecahan ? { nomor: b.nomor, jumlah: rencana.length } : null,
      }, opsiFilter);

      let balasan = await panggilLLM(prompt);
      percobaan += balasan.percobaan;
      modelTerakhir = balasan.model || modelTerakhir;
      jsonModeAktif = balasan.json_mode;

      let mentah = null;
      let galatUrai = null;
      try {
        mentah = uraiKeluaranLLM(balasan.isi);
      } catch (err) {
        galatUrai = err;
      }

      const kurang = galatUrai ? ['JSON tidak dapat dibaca'] : bagianKurangLengkap(mentah, jenisDokumen);

      if (k.koreksiOtomatis && (galatUrai || kurang.length)) {
        console.warn(`[llm] koreksi otomatis: keluaran belum lengkap (${kurang.join(', ')}); mengirim ulang permintaan.`);
        balasan = await panggilLLM({
          system: prompt.system,
          user: `${prompt.user}\n\n`
            + `KELUARAN SEBELUMNYA BELUM LENGKAP: ${kurang.join('; ')}.\n`
            + 'Kirim ulang HANYA satu objek JSON yang memuat SEMUA kunci pada skema, '
            + 'dengan nama kunci persis seperti skema. Bila memang tidak ada indikasi '
            + 'kemiripan, kirim flagged_passages sebagai array kosong.',
        });
        percobaan += balasan.percobaan;
        modelTerakhir = balasan.model || modelTerakhir;
        jsonModeAktif = balasan.json_mode;
        mentah = uraiKeluaranLLM(balasan.isi);
        koreksiDipakai = true;
      } else if (galatUrai) {
        throw galatUrai;
      }

      if (balasan.penggunaan) {
        token.ada = true;
        token.prompt += Number(balasan.penggunaan.prompt_tokens) || 0;
        token.completion += Number(balasan.penggunaan.completion_tokens) || 0;
        token.total += Number(balasan.penggunaan.total_tokens) || 0;
      }

      hasilBagian.push({ hasil: normalisasiHasilLLM(mentah, jenisDokumen), kata: b.kata });
    }

    const hasil = gabungHasilBagian(hasilBagian, jenisDokumen);
    const kataTerkirim = rencana.reduce((jumlah, b) => jumlah + b.kata, 0);
    const bertahap = Boolean(pecahan);

    let peringatan = null;
    if (bertahap) {
      peringatan = `Dokumen dianalisis dalam ${rencana.length} bagian (masing-masing `
        + `maksimal ${config.TARGET_KATA_BAGIAN} kata); skor akhir adalah rata-rata berbobot.`;
      if (pecahan.terpotong) {
        peringatan += ` Hanya ${kataTerkirim} kata pertama dari total ${pecahan.totalKata} kata `
          + 'yang diperiksa karena batas waktu per panggilan LLM.';
      }
    }

    return {
      hasil,
      info: {
        mode: 'llm',
        label: `llm-${aiConfigService.penyediaEfektif()}-v1 (${modelTerakhir})`
          + (bertahap ? ` bertahap-${rencana.length}` : ''),
        model: modelTerakhir,
        endpoint_host: aiConfigService.hostLLM(),
        json_mode: jsonModeAktif,
        percobaan,
        durasi_ms: Date.now() - mulai,
        jumlah_kata_terkirim: kataTerkirim,
        teks_dipotong: bertahap ? Boolean(pecahan.terpotong) : Boolean(rencana[0].dipotong),
        bagian: rencana.length,
        koreksi: koreksiDipakai,
        token: token.ada ? {
          prompt: token.prompt,
          completion: token.completion,
          total: token.total,
        } : null,
        peringatan,
      },
    };
  }

  function simulasikanAnalisis(jenisDokumen = 'Proposal Tugas Akhir') {
    const skor = 28;
    const daftar = daftarStruktur(jenisDokumen);
    const structure_analysis = {};
    daftar.forEach((bagian, idx) => {
      // Simulasikan mayoritas bagian terdeteksi dengan 1 bagian terakhir sebelum Daftar Pustaka belum lengkap
      structure_analysis[bagian] = daftar.length >= 2 ? idx !== daftar.length - 2 : true;
    });
    return {
      status: 'success',
      overall_similarity_score: skor,
      classification_level: aiConfigService.klasifikasiIndikasi(skor),
      structure_analysis,
      flagged_passages: [
        {
          text: CONTOH_KUTIPAN.text,
          similarity_percentage: CONTOH_KUTIPAN.similarity_percentage,
          source_reference: CONTOH_KUTIPAN.source_reference,
        },
      ],
    };
  }

  function infoFallback(peringatan) {
    return {
      mode: 'simulasi-fallback',
      label: 'simulasi-llm-v1 (fallback, mock data progress 30%)',
      model: null,
      endpoint_host: null,
      json_mode: null,
      percobaan: 0,
      durasi_ms: 0,
      jumlah_kata_terkirim: null,
      teks_dipotong: false,
      bagian: 1,
      koreksi: false,
      token: null,
      peringatan,
    };
  }

  function lengkapiAnalisis(hasilInti, meta, ekstraksi, req) {
    return {
      ...hasilInti,
      document_metadata: {
        user_id: req && req.pengguna ? req.pengguna.id : null,
        user_email: req && req.pengguna ? req.pengguna.email : null,
        nim: meta.nim,
        nama: meta.nama,
        judul: meta.judul,
        jenis_dokumen: meta.jenis_dokumen,
      },
      teks_dokumen: extractorService.ringkasEkstraksi(ekstraksi),
    };
  }

  async function analisisDokumen(meta, ekstraksi, req, opsiFilter = {}, onProgress = null) {
    if (!aiConfigService.llmSiap()) {
      const pesan = 'Analisis AI belum dikonfigurasi: aktifkan layanan AI dan isi kunci API '
        + 'pada panel Admin "Pengaturan AI", atau isi LLM_API_KEY pada berkas .env.';
      if (!config.LLM_FALLBACK_SIMULASI) {
        console.error(`[llm] ${pesan}`);
        throw new AppError(500, pesan, {
          penyedia: aiConfigService.penyediaEfektif(),
          model: aiConfigService.konfigLlm().model,
          llm_dikonfigurasi: false,
        });
      }
      if (typeof onProgress === 'function') {
        onProgress({
          status: 'analyzing',
          tahap: 'analyzing',
          bagian_saat_ini: 1,
          total_bagian: 1,
          pesan_status: 'Menjalankan analisis dokumen (mode simulasi)…',
        });
      }
      console.warn(`[llm] ${pesan} -> memakai fallback simulasi (LLM_FALLBACK_SIMULASI=true).`);
      return {
        analisis: lengkapiAnalisis(simulasikanAnalisis(meta.jenis_dokumen), meta, ekstraksi, req),
        info: infoFallback(pesan),
      };
    }

    try {
      const keluaran = await analisisDenganLLM(meta, ekstraksi, opsiFilter, onProgress);
      return {
        analisis: lengkapiAnalisis(keluaran.hasil, meta, ekstraksi, req),
        info: keluaran.info,
      };
    } catch (err) {
      const sebab = err.message || 'kesalahan tidak dikenal pada layanan LLM';
      if (!config.LLM_FALLBACK_SIMULASI) {
        console.error(`[llm] ${sebab}`);
        throw new AppError(500, `Analisis AI gagal: ${sebab}`, {
          penyedia: aiConfigService.penyediaEfektif(),
          model: aiConfigService.konfigLlm().model,
          status_llm: err.statusCode || null,
          ...(err.detail ? { detail_llm: err.detail } : {}),
        });
      }
      const alasan = `analisis LLM gagal: ${sebab}`;
      console.warn(`[llm] ${alasan} -> memakai fallback simulasi.`);
      return {
        analisis: lengkapiAnalisis(simulasikanAnalisis(meta.jenis_dokumen), meta, ekstraksi, req),
        info: infoFallback(alasan),
      };
    }
  }

  return {
    panggilLLM,
    analisisDokumen,
    promptSistem,
    normalisasiHasilLLM,
    bagianKurangLengkap,
    gabungHasilBagian,
    simulasikanAnalisis,
  };
}

module.exports = { createLlmService };
