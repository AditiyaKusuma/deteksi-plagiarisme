/* ============================================================================
 * format.js — Utilitas format & klasifikasi yang dipakai lintas halaman
 * ========================================================================== */

export function formatBytes(bytes) {
  const value = Number(bytes);
  if (!value) return '0 B';

  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return `${(value / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);

  try {
    return `${date.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })}, ${date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`;
  } catch {
    return date.toISOString();
  }
}

export function formatDateTimeShort(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';

  try {
    return `${date.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })}, ${date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`;
  } catch {
    return '—';
  }
}

export function formatDateShort(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';

  try {
    return date.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Klasifikasi skor kemiripan mengikuti ambang yang dapat diubah dari
 * panel Admin (default: rendah < 20, sedang 20-49, tinggi >= 50).
 */
export function scoreLevel(score, high = 50, medium = 20) {
  const value = Number(score) || 0;

  if (value >= high) {
    return {
      key: 'tinggi',
      label: 'Tinggi',
      full: 'Indikasi Tinggi',
      badge: 'bg-rose-50 text-rose-700 ring-rose-200',
      text: 'text-rose-600',
      bar: 'bg-rose-500',
      dot: 'bg-rose-500',
      hex: '#e11d48',
    };
  }

  if (value >= medium) {
    return {
      key: 'sedang',
      label: 'Sedang',
      full: 'Indikasi Sedang',
      badge: 'bg-amber-50 text-amber-700 ring-amber-200',
      text: 'text-amber-600',
      bar: 'bg-amber-500',
      dot: 'bg-amber-500',
      hex: '#f59e0b',
    };
  }

  return {
    key: 'rendah',
    label: 'Rendah',
    full: 'Indikasi Rendah',
    badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    text: 'text-emerald-600',
    bar: 'bg-emerald-500',
    dot: 'bg-emerald-500',
    hex: '#10b981',
  };
}

export function levelKeyFromLabel(label, score, high = 50, medium = 20) {
  const text = String(label || '').toLowerCase();
  if (text.includes('tinggi')) return 'tinggi';
  if (text.includes('sedang')) return 'sedang';
  if (text.includes('rendah')) return 'rendah';
  return scoreLevel(score, high, medium).key;
}

export function levelForLabel(label, score, high = 50, medium = 20) {
  return scoreLevel(score, high, medium).key === levelKeyFromLabel(label, score, high, medium)
    ? scoreLevel(score, high, medium)
    : levelForKey(levelKeyFromLabel(label, score, high, medium));
}

export function levelForKey(key) {
  if (key === 'tinggi') return scoreLevel(100, 50, 20);
  if (key === 'sedang') return scoreLevel(30, 50, 20);
  return scoreLevel(0, 50, 20);
}

export function jenisKey(jenis) {
  return String(jenis || '').toLowerCase().includes('laporan') ? 'laporan' : 'proposal';
}

export function jenisLabel(jenis) {
  return jenisKey(jenis) === 'laporan' ? 'Laporan Tugas Akhir' : 'Proposal Tugas Akhir';
}

export function initials(name) {
  const words = String(name || '?').trim().split(/\s+/);
  const first = words[0] ? words[0].charAt(0) : '?';
  const last = words.length > 1 ? words[words.length - 1].charAt(0) : '';
  return `${first}${last}`.toUpperCase();
}

export function extensionOf(filename) {
  const parts = String(filename || '').toLowerCase().split('.');
  return parts.length > 1 ? parts.pop() : '';
}

export function fileKind(filename) {
  const ext = extensionOf(filename);
  if (ext === 'pdf') return 'pdf';
  if (ext === 'doc' || ext === 'docx') return 'word';
  return 'other';
}

export function safeRedirect(value, fallback) {
  const target = String(value || '');
  if (target.startsWith('/') && !target.startsWith('//')) return target;
  return fallback;
}

export function numberOrZero(value) {
  const n = Number(value);
  return Number.isNaN(n) ? 0 : n;
}

export function formatRupiah(value) {
  const n = Math.round(Number(value) || 0);
  try {
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0,
    }).format(n);
  } catch {
    return `Rp${n.toLocaleString('id-ID')}`;
  }
}

export function paymentStatusMeta(status) {
  const key = String(status || '').toLowerCase();
  if (key === 'paid') return { label: 'Lunas', tone: 'emerald' };
  if (key === 'waiting_verification') return { label: 'Menunggu Verifikasi', tone: 'blue' };
  if (key === 'pending') return { label: 'Menunggu Bayar', tone: 'amber' };
  if (key === 'rejected') return { label: 'Ditolak', tone: 'rose' };
  if (key === 'expired') return { label: 'Kedaluwarsa', tone: 'slate' };
  if (key === 'cancelled') return { label: 'Dibatalkan', tone: 'slate' };
  return { label: status || '—', tone: 'slate' };
}
