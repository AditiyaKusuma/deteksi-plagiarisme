'use strict';

const { AppError } = require('../utils/errors');
const { keAngka, batasiAngka, keBoolean, kunciLonggar, jedaMs } = require('../utils/helpers');

const PROMPT_SISTEM_INTI = 'Anda adalah sistem penguji orisinalitas dokumen akademik '
  + 'proposal dan laporan TA. Tugas Anda adalah menganalisis teks yang diberikan, '
  + 'mengidentifikasi indikasi kemiripan/plagiarisme, memeriksa kelengkapan struktur bab, '
  + 'dan mengembalikan keluaran STRICTLY dalam format JSON tanpa teks tambahan di luar JSON.';

const POLA_STRUKTUR_HEURISTIK = {
  'Cover / Halaman Judul': [
    /\b(?:proposal\s+tugas\s+akhir|laporan\s+tugas\s+akhir|skripsi|tugas\s+akhir|halaman\s+judul|disusun\s+oleh|program\s+studi|fakultas)\b/i,
  ],
  Abstrak: [
    /(?:^|\n|\.\s+)[ \t]*(?:abstrak|abstract|intisari)\b/i,
  ],
  'Bab I Pendahuluan': [
    /\bbab\s*(?:i|1)\b/i,
    /(?:^|\n|\.\s+)[ \t]*(?:bab\s*(?:i|1)\s*[:.-]?\s*)?pendahuluan\b/i,
  ],
  'Bab II Tinjauan Pustaka': [
    /\bbab\s*(?:ii|2)\b/i,
    /\b(?:tinjauan\s+pustaka|landasan\s+teori|kajian\s+pustaka)\b/i,
  ],
  'Bab III Metodologi': [
    /\bbab\s*(?:iii|3)\b/i,
    /\b(?:metodologi(?:\s+penelitian)?|metode\s+penelitian)\b/i,
  ],
  'Bab IV Hasil dan Pembahasan': [
    /\bbab\s*(?:iv|4)\b/i,
    /\b(?:hasil\s+dan\s+pembahasan|hasil\s+penelitian|implementasi\s+dan\s+pengujian)\b/i,
  ],
  'Bab V Kesimpulan dan Saran': [
    /\bbab\s*(?:v|5)\b/i,
    /\b(?:kesimpulan\s+dan\s+saran|simpulan\s+dan\s+saran|kesimpulan|penutup)\b/i,
  ],
  'Daftar Pustaka': [
    /\b(?:daftar\s+pustaka|daftar\s+referensi|bibliography|references)\b/i,
  ],
};

function createLlmService({ config, aiConfigService, extractorService }) {
  function daftarStruktur(jenisDokumen) {
    if (typeof config.strukturUntukJenis === 'function') {
      return config.strukturUntukJenis(jenisDokumen);
    }
    return Array.isArray(config.STRUKTUR_DOKUMEN) ? [...config.STRUKTUR_DOKUMEN] : [];
  }

  function klasifikasiSkor(skor, konfig = null) {
    if (konfig && typeof aiConfigService.klasifikasiDariAmbang === 'function') {
      return aiConfigService.klasifikasiDariAmbang(skor, konfig.ambangTinggi, konfig.ambangSedang);
    }
    if (typeof aiConfigService.klasifikasiIndikasiSync === 'function') {
      return aiConfigService.klasifikasiIndikasiSync(skor);
    }
    if (skor >= 50) return 'Tinggi';
    if (skor >= 20) return 'Sedang';
    return 'Rendah';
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

  function promptSistem(jenisDokumen = 'Proposal Tugas Akhir', opsiFilter = {}, konfig = null) {
    const ambangSedang = konfig?.ambangSedang ?? 20;
    const ambangTinggi = konfig?.ambangTinggi ?? 50;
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
      `- classification_level: "Rendah" bila skor < ${ambangSedang}, `
        + `"Sedang" bila ${ambangSedang}-${ambangTinggi - 1}, `
        + `"Tinggi" bila >= ${ambangTinggi}.`,
      '- structure_analysis: bernilai boolean; true hanya bila bagian itu benar-benar ada di dokumen.',
      '- flagged_passages: maksimal 10 temuan, diurutkan dari persentase terbesar.',
      '- Isi "text" dengan kutipan PERSIS dari dokumen, bukan karangan (maksimal 300 karakter).',
      '- Bila tidak ada indikasi kemiripan, kirim flagged_passages sebagai array kosong.',
      ...aturanTambahan,
      '- Seluruh isi balasan memakai bahasa Indonesia.',
    ].join('\n');
  }

  function susunPromptAnalisis(meta, teks, infoPanjang, opsiFilter = {}, konfig = null) {
    return {
      system: promptSistem(meta.jenis_dokumen, opsiFilter, konfig),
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

  function galatDariPenyedia(status, teksRespons) {
    // Log detail respons penyedia hanya di sisi server, jangan bocorkan ke klien.
    console.error(`[llm] Penyedia menolak permintaan (HTTP ${status}):`, String(teksRespons || '').slice(0, 500));
    let pesanAman;
    if (status === 401 || status === 403) {
      pesanAman = 'Autentikasi layanan AI ditolak oleh penyedia. Hubungi Administrator untuk memeriksa kunci API.';
    } else if (status === 429) {
      pesanAman = 'Layanan AI sedang mencapai batas permintaan. Silakan coba lagi beberapa saat lagi.';
    } else if (status === 400) {
      pesanAman = 'Permintaan analisis tidak diterima oleh layanan AI. Silakan coba lagi.';
    } else {
      pesanAman = 'Layanan analisis AI gagal memproses dokumen. Silakan coba lagi beberapa saat lagi.';
    }
    return new AppError(
      status === 400 ? 400 : 502,
      pesanAman,
      { status_llm: status },
    );
  }

  async function panggilApiOpenAI(prompt, pakaiJsonMode, signal, k) {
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
      throw new AppError(502, 'Respons layanan AI tidak valid.');
    }

    const isi = data && data.choices && data.choices[0]
      && data.choices[0].message && data.choices[0].message.content;

    if (!isi || !String(isi).trim()) {
      throw new AppError(502, 'Respons layanan AI tidak memuat isi analisis.');
    }

    return {
      isi: String(isi),
      model: data.model || k.model,
      penggunaan: data.usage || null,
    };
  }

  async function panggilApiGemini(prompt, pakaiJsonMode, signal, k) {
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
      throw new AppError(502, 'Respons layanan AI tidak valid.');
    }

    const kandidat = data && Array.isArray(data.candidates) ? data.candidates[0] : null;
    const bagian = kandidat && kandidat.content && Array.isArray(kandidat.content.parts)
      ? kandidat.content.parts : [];
    const isi = bagian.map((p) => (p && p.text) || '').join('').trim();

    if (!isi) {
      const blokir = data && data.promptFeedback && data.promptFeedback.blockReason
        ? ' Permintaan diblokir oleh filter keamanan penyedia AI.'
        : '';
      throw new AppError(502, `Respons layanan AI tidak memuat isi analisis.${blokir}`, {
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

  async function panggilApiAnthropic(prompt, signal, k) {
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
      throw new AppError(502, 'Respons layanan AI tidak valid.');
    }

    const blok = Array.isArray(data.content) ? data.content : [];
    const isi = blok.filter((b) => b && b.type === 'text').map((b) => b.text || '').join('').trim();
    if (!isi) {
      throw new AppError(502, 'Respons layanan AI tidak memuat isi analisis.');
    }

    const penggunaan = data.usage ? {
      prompt_tokens: data.usage.input_tokens ?? null,
      completion_tokens: data.usage.output_tokens ?? null,
      total_tokens: (Number(data.usage.input_tokens) || 0) + (Number(data.usage.output_tokens) || 0),
    } : null;

    return { isi, model: data.model || k.model, penggunaan };
  }

  async function kirimPermintaanLLM(prompt, pakaiJsonMode, konfig = null) {
    const k = konfig || (await aiConfigService.konfigLlm());
    const pengendali = new AbortController();
    const pewaktu = setTimeout(() => pengendali.abort(), k.timeoutMs);

    try {
      if (k.penyedia === 'gemini') {
        return await panggilApiGemini(prompt, pakaiJsonMode, pengendali.signal, k);
      }
      if (k.penyedia === 'anthropic') {
        return await panggilApiAnthropic(prompt, pengendali.signal, k);
      }
      return await panggilApiOpenAI(prompt, pakaiJsonMode, pengendali.signal, k);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err.name === 'AbortError') {
        console.error(`[llm] Timeout menghubungi layanan LLM (${k.timeoutMs} ms) di ${k.endpoint}.`);
        throw new AppError(504, 'Permintaan ke layanan analisis AI melebihi batas waktu. Silakan coba lagi.');
      }
      console.error(`[llm] Gagal menghubungi layanan LLM di ${k.endpoint}:`, err?.message || err);
      throw new AppError(
        502,
        'Layanan analisis AI sedang tidak dapat dihubungi. Silakan coba lagi beberapa saat lagi atau hubungi Administrator.',
      );
    } finally {
      clearTimeout(pewaktu);
    }
  }

  async function panggilLLM(prompt, konfig = null) {
    const k = konfig || (await aiConfigService.konfigLlm());
    let pakaiJsonMode = config.LLM_JSON_MODE !== 'off';
    const bolehUlang = config.LLM_JSON_MODE === 'auto';
    let percobaan = 0;
    let ulangSibuk = 0;

    for (;;) {
      percobaan += 1;
      try {
        const keluaran = await kirimPermintaanLLM(prompt, pakaiJsonMode, k);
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
    if (!isi) throw new AppError(502, 'Keluaran layanan AI kosong.');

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

    throw new AppError(502, 'Keluaran layanan AI tidak dapat dibaca sebagai JSON terstruktur.');
  }

  function normalisasiHasilLLM(mentah, jenisDokumen = 'Proposal Tugas Akhir', konfig = null) {
    if (!mentah || typeof mentah !== 'object' || Array.isArray(mentah)) {
      throw new AppError(502, 'Keluaran layanan AI bukan objek JSON.');
    }

    const nilaiSkor = mentah.overall_similarity_score !== undefined
      ? mentah.overall_similarity_score
      : (mentah.skor !== undefined ? mentah.skor : mentah.similarity_score);
    const skor = batasiAngka(keAngka(nilaiSkor), 0, 100);
    if (!Number.isFinite(skor)) {
      throw new AppError(502, 'Keluaran layanan AI tidak memuat "overall_similarity_score" berupa angka.');
    }

    const labelKlasifikasi = String(mentah.classification_level || mentah.klasifikasi || '')
      .trim().toLowerCase();
    const klasifikasi = ['Rendah', 'Sedang', 'Tinggi']
      .find((k) => k.toLowerCase() === labelKlasifikasi) || klasifikasiSkor(skor, konfig);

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

  function gabungHasilBagian(daftar, jenisDokumen = 'Proposal Tugas Akhir', konfig = null) {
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
      classification_level: klasifikasiSkor(skor, konfig),
      structure_analysis,
      flagged_passages: temuan.slice(0, 10),
    };
  }

  function deteksiStrukturHeuristik(teks, jenisDokumen = 'Proposal Tugas Akhir') {
    const daftar = daftarStruktur(jenisDokumen);
    const isi = String(teks || '').replace(/\r\n?/g, '\n');
    const structure_analysis = {};

    daftar.forEach((bagian) => {
      const polaList = POLA_STRUKTUR_HEURISTIK[bagian] || [];
      const terdeteksi = polaList.some((re) => re.test(isi));
      structure_analysis[bagian] = terdeteksi;
    });

    return structure_analysis;
  }

  async function analisisDenganLLM(meta, ekstraksi, opsiFilter = {}, onProgress = null) {
    const k = await aiConfigService.konfigLlm();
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
        await onProgress({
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
      }, opsiFilter, k);

      let balasan = await panggilLLM(prompt, k);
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
        }, k);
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

      hasilBagian.push({ hasil: normalisasiHasilLLM(mentah, jenisDokumen, k), kata: b.kata });
    }

    const hasil = gabungHasilBagian(hasilBagian, jenisDokumen, k);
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
        label: `llm-${k.penyedia}-v1 (${modelTerakhir})`
          + (bertahap ? ` bertahap-${rencana.length}` : ''),
        model: modelTerakhir,
        endpoint_host: null,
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

  /**
   * Analisis fallback lokal tanpa data mock/fiktif:
   * - Mendeteksi struktur bab secara heuristik dari teks dokumen nyata.
   * - Tidak pernah menyisipkan kutipan fiktif (`flagged_passages: []`).
   * - Skor dasar 0 (skor kemiripan nyata berasal dari pemeriksaan korpus internal).
   */
  function simulasikanAnalisis(jenisDokumen = 'Proposal Tugas Akhir', teksDokumen = '', konfig = null) {
    const teksBersih = String(teksDokumen || '').trim();
    const structure_analysis = teksBersih
      ? deteksiStrukturHeuristik(teksBersih, jenisDokumen)
      : (() => {
          const daftar = daftarStruktur(jenisDokumen);
          const hasil = {};
          daftar.forEach((bagian) => {
            hasil[bagian] = false;
          });
          return hasil;
        })();

    const skor = 0;
    return {
      status: 'success',
      overall_similarity_score: skor,
      classification_level: klasifikasiSkor(skor, konfig),
      structure_analysis,
      flagged_passages: [],
    };
  }

  function infoFallback(peringatan) {
    return {
      mode: 'heuristik-fallback',
      label: 'analisis-heuristik-lokal-v1 (fallback)',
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
    const k = await aiConfigService.konfigLlm();
    const siap = await aiConfigService.llmSiap();

    if (!siap) {
      if (k.endpointLoopbackDiVercel) {
        console.error(`[llm] LLM_BASE_URL menunjuk ke loopback (${k.endpoint}) pada lingkungan Vercel.`);
      }
      const pesanAman = k.endpointLoopbackDiVercel
        ? 'Konfigurasi layanan AI di server belum valid untuk lingkungan cloud. Hubungi Administrator.'
        : 'Layanan analisis AI belum dikonfigurasi pada server. Hubungi Administrator untuk mengaktifkan layanan AI.';

      if (!config.LLM_FALLBACK_SIMULASI) {
        console.error(`[llm] ${pesanAman}`);
        throw new AppError(503, pesanAman, {
          llm_dikonfigurasi: false,
        });
      }

      if (typeof onProgress === 'function') {
        await onProgress({
          status: 'analyzing',
          tahap: 'analyzing',
          bagian_saat_ini: 1,
          total_bagian: 1,
          pesan_status: 'Menjalankan analisis struktur lokal dan korpus internal…',
        });
      }
      console.warn('[llm] Layanan AI belum siap -> memakai fallback analisis heuristik lokal (LLM_FALLBACK_SIMULASI=true).');
      const peringatanFallback = 'Layanan AI sedang tidak tersedia; hasil disusun menggunakan analisis struktur lokal dan korpus internal.';
      return {
        analisis: lengkapiAnalisis(simulasikanAnalisis(meta.jenis_dokumen, ekstraksi.teks, k), meta, ekstraksi, req),
        info: infoFallback(peringatanFallback),
      };
    }

    try {
      const keluaran = await analisisDenganLLM(meta, ekstraksi, opsiFilter, onProgress);
      return {
        analisis: lengkapiAnalisis(keluaran.hasil, meta, ekstraksi, req),
        info: keluaran.info,
      };
    } catch (err) {
      console.error('[llm] Analisis AI gagal:', err?.message || err);
      if (!config.LLM_FALLBACK_SIMULASI) {
        const statusOut = err instanceof AppError && [400, 502, 503, 504].includes(err.statusCode)
          ? err.statusCode
          : 502;
        const pesanOut = err instanceof AppError && err.message
          ? err.message
          : 'Layanan analisis AI sedang mengalami gangguan. Silakan coba lagi beberapa saat lagi.';
        throw new AppError(statusOut, pesanOut, {
          llm_error: true,
        });
      }
      console.warn('[llm] Analisis LLM gagal -> memakai fallback analisis heuristik lokal.');
      const peringatanFallback = 'Layanan AI sedang tidak tersedia; hasil disusun menggunakan analisis struktur lokal dan korpus internal.';
      return {
        analisis: lengkapiAnalisis(simulasikanAnalisis(meta.jenis_dokumen, ekstraksi.teks, k), meta, ekstraksi, req),
        info: infoFallback(peringatanFallback),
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
    deteksiStrukturHeuristik,
    simulasikanAnalisis,
  };
}

module.exports = { createLlmService };
