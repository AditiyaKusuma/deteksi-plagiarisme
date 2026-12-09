/* ============================================================================
 * highlight.js — Pemecahan segmen teks aman (tanpa v-html) & helper ekspor CSV/JSON
 * ========================================================================== */

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Mencari rentang [start, end) untuk sebuah potongan kutipan di dalam fullText.
 * Mendukung pencocokan persis (case-insensitive) maupun toleransi variasi spasi/baris baru.
 */
function findMatchRanges(fullText, needle) {
  const cleanNeedle = String(needle || '').trim();
  if (!cleanNeedle || cleanNeedle.length < 6) return [];

  const lowerFull = fullText.toLowerCase();
  const lowerNeedle = cleanNeedle.toLowerCase();
  const ranges = [];

  // 1) Pencocokan langsung (case-insensitive)
  let pos = lowerFull.indexOf(lowerNeedle);
  while (pos !== -1) {
    ranges.push({ start: pos, end: pos + cleanNeedle.length });
    pos = lowerFull.indexOf(lowerNeedle, pos + cleanNeedle.length);
  }
  if (ranges.length) return ranges;

  // 2) Pencocokan fleksibel terhadap variasi spasi / newline (maks 40 kata agar regex tetap cepat)
  const words = cleanNeedle
    .replace(/[“”"']/g, '')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 3) {
    const sample = words.slice(0, Math.min(words.length, 32));
    const pattern = sample.map(escapeRegExp).join('[\\s\\u00A0]+');
    try {
      const regex = new RegExp(pattern, 'gi');
      let match = regex.exec(fullText);
      let guard = 0;
      while (match && guard < 10) {
        ranges.push({ start: match.index, end: match.index + match[0].length });
        guard += 1;
        match = regex.exec(fullText);
      }
      if (ranges.length) return ranges;
    } catch {
      /* abaikan bila pola terlalu panjang */
    }
  }

  // 3) Fallback frasa awal (6 kata pertama) untuk kutipan yang terpotong elipsis
  if (words.length >= 6) {
    const head = words.slice(0, 6).map(escapeRegExp).join('[\\s\\u00A0]+');
    try {
      const regex = new RegExp(head, 'i');
      const match = regex.exec(fullText);
      if (match) {
        const end = Math.min(fullText.length, match.index + Math.min(cleanNeedle.length, 260));
        ranges.push({ start: match.index, end });
      }
    } catch {
      /* abaikan */
    }
  }

  return ranges;
}

/**
 * Memecah teks lengkap menjadi daftar segmen teks polos & segmen ter-highlight.
 * Dirancang agar Vue merender setiap segmen sebagai text node biasa (aman dari XSS).
 *
 * @param {string} fullText
 * @param {Array<{id?: string, text?: string, similarity_percentage?: number, source_reference?: string|null, tipe?: string, origin?: string}>} highlights
 * @returns {Array<{key: string, text: string, highlighted: boolean, highlightIndex: number|null, id: string|null, similarity: number, source: string, tipe: string, origin: string}>}
 */
export function buildHighlightSegments(fullText, highlights = []) {
  const text = String(fullText || '');
  if (!text) return [];

  const list = Array.isArray(highlights) ? highlights : [];
  const rawSpans = [];

  list.forEach((item, idx) => {
    const snippet = String(item?.text || '').trim();
    if (!snippet) return;
    const similarity = Math.max(0, Math.min(100, Number(item?.similarity_percentage) || 0));
    const ranges = findMatchRanges(text, snippet);
    ranges.forEach((range) => {
      if (range.end > range.start) {
        rawSpans.push({
          start: range.start,
          end: range.end,
          id: item?.id || `hl-${idx}`,
          similarity,
          source: item?.source_reference || '',
          tipe: item?.tipe || 'leksikal',
          origin: item?.origin || 'ai',
        });
      }
    });
  });

  if (!rawSpans.length) {
    return [
      {
        key: 'seg-0',
        text,
        highlighted: false,
        highlightIndex: null,
        id: null,
        similarity: 0,
        source: '',
        tipe: '',
        origin: '',
      },
    ];
  }

  // Urutkan berdasarkan posisi mulai, lalu prioritas kemiripan tertinggi & panjang terpanjang
  rawSpans.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (b.similarity !== a.similarity) return b.similarity - a.similarity;
    return (b.end - b.start) - (a.end - a.start);
  });

  // Selesaikan tumpang tindih tanpa kehilangan bagian terindikasi
  const resolved = [];
  rawSpans.forEach((span) => {
    const prev = resolved[resolved.length - 1];
    if (!prev || span.start >= prev.end) {
      resolved.push({ ...span });
      return;
    }

    // Jika tumpang tindih, pilih rentang yang lebih tinggi kemiripannya untuk area bertumpuk
    if (span.end <= prev.end) {
      if (span.similarity > prev.similarity) {
        const prevEnd = prev.end;
        const prevClone = { ...prev };
        prev.end = span.start;
        if (prev.end <= prev.start) resolved.pop();
        resolved.push({ ...span });
        if (span.end < prevEnd) {
          resolved.push({ ...prevClone, start: span.end, end: prevEnd });
        }
      }
      return;
    }

    if (span.similarity > prev.similarity) {
      prev.end = span.start;
      if (prev.end <= prev.start) resolved.pop();
      resolved.push({ ...span });
    } else {
      resolved.push({ ...span, start: prev.end });
    }
  });

  const segments = [];
  let cursor = 0;
  let highlightIndex = 0;

  resolved.forEach((span, idx) => {
    if (span.start > cursor) {
      segments.push({
        key: `plain-${idx}-${cursor}`,
        text: text.slice(cursor, span.start),
        highlighted: false,
        highlightIndex: null,
        id: null,
        similarity: 0,
        source: '',
        tipe: '',
        origin: '',
      });
    }
    if (span.end > span.start) {
      segments.push({
        key: `hl-${idx}-${span.start}`,
        text: text.slice(span.start, span.end),
        highlighted: true,
        highlightIndex,
        id: span.id,
        similarity: span.similarity,
        source: span.source,
        tipe: span.tipe,
        origin: span.origin,
      });
      highlightIndex += 1;
      cursor = span.end;
    }
  });

  if (cursor < text.length) {
    segments.push({
      key: `plain-tail-${cursor}`,
      text: text.slice(cursor),
      highlighted: false,
      highlightIndex: null,
      id: null,
      similarity: 0,
      source: '',
      tipe: '',
      origin: '',
    });
  }

  return segments;
}

export function highlightToneClass(similarity, active = false) {
  const score = Number(similarity) || 0;
  const ring = active ? ' ring-2 ring-offset-1 ring-slate-900' : '';
  if (score >= 50) {
    return `bg-rose-200/90 text-rose-950 border-b-2 border-rose-500${ring}`;
  }
  if (score >= 20) {
    return `bg-amber-200/90 text-amber-950 border-b-2 border-amber-500${ring}`;
  }
  return `bg-sky-200/80 text-sky-950 border-b-2 border-sky-500${ring}`;
}

export function escapeCsvCell(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (/[",\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsv(headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(',')];
  (rows || []).forEach((row) => {
    lines.push(row.map(escapeCsvCell).join(','));
  });
  return `\uFEFF${lines.join('\r\n')}`;
}

export function downloadBlobFile(content, filename, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(objectUrl), 1000);
}
