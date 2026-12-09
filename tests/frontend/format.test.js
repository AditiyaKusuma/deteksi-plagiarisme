import { describe, expect, it } from 'vitest';
import {
  extensionOf,
  fileKind,
  formatBytes,
  formatRupiah,
  initials,
  jenisKey,
  jenisLabel,
  levelKeyFromLabel,
  paymentStatusMeta,
  safeRedirect,
  scoreLevel,
} from '@/lib/format';
import {
  buildCsv,
  buildHighlightSegments,
  escapeCsvCell,
  highlightToneClass,
} from '@/lib/highlight';

describe('format.js utilities', () => {
  it('formats byte sizes cleanly', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(2.5 * 1024 * 1024)).toBe('2.5 MB');
  });

  it('formats Rupiah amounts without decimals', () => {
    const formatted = formatRupiah(25000);
    expect(formatted).toContain('25.000');
    expect(formatted).toMatch(/Rp/i);
  });

  it('classifies similarity scores across thresholds', () => {
    expect(scoreLevel(10).key).toBe('rendah');
    expect(scoreLevel(20).key).toBe('sedang');
    expect(scoreLevel(49).key).toBe('sedang');
    expect(scoreLevel(50).key).toBe('tinggi');
    expect(scoreLevel(75, 80, 40).key).toBe('sedang');
    expect(levelKeyFromLabel('Indikasi Tinggi', 10)).toBe('tinggi');
    expect(levelKeyFromLabel('', 65)).toBe('tinggi');
  });

  it('guards redirect paths against open redirects', () => {
    expect(safeRedirect('/riwayat', '/upload')).toBe('/riwayat');
    expect(safeRedirect('/hasil/DOC-1?tab=1', '/upload')).toBe('/hasil/DOC-1?tab=1');
    expect(safeRedirect('//evil.example/phish', '/upload')).toBe('/upload');
    expect(safeRedirect('https://evil.example', '/upload')).toBe('/upload');
    expect(safeRedirect('', '/upload')).toBe('/upload');
  });

  it('maps payment statuses, initials, and file kinds accurately', () => {
    expect(paymentStatusMeta('paid')).toEqual({ label: 'Lunas', tone: 'emerald' });
    expect(paymentStatusMeta('waiting_verification').tone).toBe('blue');
    expect(paymentStatusMeta('expired').label).toBe('Kedaluwarsa');
    expect(initials('Aditiya Kusuma')).toBe('AK');
    expect(initials('Admin')).toBe('A');
    expect(extensionOf('Skripsi.Final.DOCX')).toBe('docx');
    expect(fileKind('proposal.pdf')).toBe('pdf');
    expect(fileKind('laporan.docx')).toBe('word');
    expect(jenisKey('Laporan Tugas Akhir')).toBe('laporan');
    expect(jenisLabel('proposal')).toBe('Proposal Tugas Akhir');
  });
});

describe('highlight.js safe text segmentation & CSV helpers', () => {
  it('splits document text into plain and highlighted segments without HTML injection', () => {
    const text = 'Pendahuluan <script>alert(1)</script> membahas sistem deteksi plagiarisme akademik secara otomatis. Bagian akhir orisinal.';
    const segments = buildHighlightSegments(text, [
      {
        id: 'hl-1',
        text: '<script>alert(1)</script> membahas sistem deteksi plagiarisme',
        similarity_percentage: 72,
        source_reference: 'Dokumen Internal: Skripsi X',
        origin: 'corpus',
      },
    ]);

    const highlighted = segments.filter((s) => s.highlighted);
    expect(highlighted).toHaveLength(1);
    expect(highlighted[0].text).toContain('<script>alert(1)</script>');
    expect(highlighted[0].similarity).toBe(72);
    expect(highlighted[0].origin).toBe('corpus');
    // Rekonstruksi teks dari segmen harus sama persis dengan dokumen asli
    expect(segments.map((s) => s.text).join('')).toBe(text);
    expect(highlightToneClass(72)).toContain('bg-rose-200');
    expect(highlightToneClass(35)).toContain('bg-amber-200');
    expect(highlightToneClass(12)).toContain('bg-sky-200');
  });

  it('escapes CSV cells and adds UTF-8 BOM', () => {
    expect(escapeCsvCell('Normal')).toBe('Normal');
    expect(escapeCsvCell('Judul, "Revisi"')).toBe('"Judul, ""Revisi"""');
    const csv = buildCsv(['ID', 'Judul'], [['1', 'A, B']]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('1,"A, B"');
  });
});
