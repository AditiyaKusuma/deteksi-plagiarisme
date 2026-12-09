import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import SimilarityBadge from '@/components/SimilarityBadge.vue';
import ResultView from '@/views/ResultView.vue';
import { request } from '@/lib/api';

function makeJsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

describe('SimilarityBadge.vue', () => {
  it('renders rounded percentage, tone classes, and optional label', () => {
    const low = mount(SimilarityBadge, { props: { score: 12.4, showLabel: true } });
    expect(low.text()).toContain('12%');
    expect(low.text()).toContain('Rendah');
    expect(low.classes()).toContain('bg-emerald-50');

    const high = mount(SimilarityBadge, { props: { score: 68.7, showLabel: true } });
    expect(high.text()).toContain('69%');
    expect(high.text()).toContain('Tinggi');
    expect(high.classes()).toContain('bg-rose-50');
  });
});

describe('ResultView.vue', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it('renders score, internal corpus card, side-by-side modal, and XSS-safe highlighted text preview', async () => {
    const xssPayload = '<img src=x onerror="window.__xss=1"> Sistem deteksi plagiarisme akademik berbasis AI.';
    const sampleResult = {
      id: 'RES-TEST-01',
      created_at: '2026-04-01T10:00:00.000Z',
      riwayat_tersimpan: true,
      overall_similarity_score: 64,
      classification_level: 'Indikasi Tinggi',
      analysis_engine: 'LLM + Korpus Internal',
      document_metadata: {
        judul: 'Implementasi Sistem Deteksi Plagiarisme',
        nim: '11241002',
        nama: 'Aditiya Kusuma',
        jenis_dokumen: 'Proposal Tugas Akhir',
      },
      berkas: {
        nama_asli: 'proposal.pdf',
        nama_tersimpan: 'proposal-123.pdf',
        ukuran: '120 KB',
      },
      structure_analysis: {
        'Cover / Halaman Judul': true,
        'Bab I Pendahuluan': true,
        'Bab II Tinjauan Pustaka': true,
        'Bab III Metodologi': false,
        'Daftar Pustaka': true,
      },
      flagged_passages: [
        {
          text: xssPayload,
          similarity_percentage: 78,
          source_reference: 'Dokumen Internal: Skripsi Pembanding',
        },
      ],
      corpus_similarity: {
        metode: 'n-gram-shingle-5 + sentence-paraphrase',
        skor_llm: 28,
        skor_korpus: 64,
        skor_revisi_sendiri: 0,
        dinaikkan_oleh_korpus: true,
        total_dokumen_pembanding: 4,
        jumlah_dokumen_cocok: 1,
        jumlah_temuan_parafrase: 0,
        dokumen_cocok: [
          {
            dokumen_id: 'DOC-OTHER-09',
            judul: 'Skripsi Pembanding Terdahulu',
            jenis_dokumen: 'Proposal Tugas Akhir',
            persentase: 64,
            jaccard: 52,
            tipe_kecocokan: 'leksikal',
            created_at: '2026-03-10T08:00:00.000Z',
            kutipan_cocok: [
              {
                text: xssPayload,
                similarity_percentage: 78,
                tipe: 'leksikal',
              },
            ],
          },
        ],
        revisi_sendiri: [],
      },
    };

    const sampleText = {
      status: 'success',
      id: 'RES-TEST-01',
      teks_lengkap: `Bab I Pendahuluan. ${xssPayload} Bagian penutup ditulis secara mandiri.`,
      teks_penuh_tersedia: true,
      jumlah_kata: 15,
      highlights: [
        {
          id: 'fp-0',
          text: xssPayload,
          similarity_percentage: 78,
          source_reference: 'Dokumen Internal: Skripsi Pembanding',
          tipe: 'leksikal',
          origin: 'corpus',
        },
      ],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const target = String(url);
      if (target.endsWith('/api/results/RES-TEST-01/text')) {
        return makeJsonResponse(sampleText);
      }
      if (target.endsWith('/api/results/RES-TEST-01')) {
        return makeJsonResponse(sampleResult);
      }
      return makeJsonResponse({ status: 'error', message: 'Not found' }, 404);
    });

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/hasil/:id', name: 'result', component: ResultView },
        { path: '/riwayat', name: 'history', component: { template: '<div />' } },
        { path: '/upload', name: 'upload', component: { template: '<div />' } },
      ],
    });
    await router.push('/hasil/RES-TEST-01');
    await router.isReady();

    const wrapper = mount(ResultView, {
      global: {
        plugins: [router],
        stubs: {
          Teleport: true,
        },
      },
    });

    await flushPromises();

    // 1) Verifikasi skor, judul, dan korpus internal tampil
    expect(wrapper.text()).toContain('64%');
    expect(wrapper.text()).toContain('Implementasi Sistem Deteksi Plagiarisme');
    expect(wrapper.text()).toContain('Skripsi Pembanding Terdahulu');
    expect(wrapper.text()).toContain('Laporan Hasil Pemeriksaan Orisinalitas Dokumen Tugas Akhir');

    // 2) Klik "Bandingkan Kutipan" membuka modal side-by-side
    const compareBtn = wrapper.findAll('button').find((b) => b.text().includes('Bandingkan Kutipan'));
    expect(compareBtn).toBeTruthy();
    await compareBtn.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Perbandingan Kutipan Side-by-Side');
    expect(wrapper.text()).toContain('Dokumen Pembanding Korpus');

    // 3) Buka tab "Pratinjau Teks & Highlight"
    const previewTab = wrapper.findAll('button[role="tab"]').find((b) =>
      b.text().includes('Pratinjau Teks'),
    );
    expect(previewTab).toBeTruthy();
    await previewTab.trigger('click');
    await flushPromises();

    const previewEl = wrapper.find('[data-testid="document-text-preview"]');
    expect(previewEl.exists()).toBe(true);
    const marks = previewEl.findAll('mark');
    expect(marks).toHaveLength(1);
    expect(marks[0].text()).toContain('<img src=x onerror="window.__xss=1">');

    // 4) Pastikan tidak ada elemen <img> yang benar-benar disuntikkan ke DOM (XSS-safe!)
    expect(previewEl.find('img').exists()).toBe(false);
    expect(window.__xss).toBeUndefined();
  });
});

describe('api.js Vercel error handling', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('extracts nested Vercel JSON error messages and translates HTTP 413/504 clearly', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeJsonResponse({ error: { code: '500', message: 'A server error has occurred' } }, 500),
    );
    await expect(request('/api/upload', { method: 'POST' })).rejects.toThrow(
      'A server error has occurred',
    );

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 413,
      text: async () => 'Request Entity Too Large',
    });
    await expect(request('/api/upload', { method: 'POST' })).rejects.toThrow(/4 MB/i);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 504,
      text: async () => 'FUNCTION_INVOCATION_TIMEOUT',
    });
    await expect(request('/api/upload', { method: 'POST' })).rejects.toThrow(/504/);
  });
});
