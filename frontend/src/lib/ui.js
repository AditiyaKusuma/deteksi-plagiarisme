/* ============================================================================
 * ui.js — Kumpulan kelas Tailwind agar tampilan tombol/input konsisten
 * ========================================================================== */

const buttonBase =
  'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition '
  + 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 '
  + 'disabled:cursor-not-allowed disabled:opacity-60';

const buttonVariants = {
  primary:
    'bg-brand-600 text-white shadow-sm hover:bg-brand-700 focus-visible:ring-brand-600',
  secondary:
    'bg-white text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 focus-visible:ring-slate-400',
  subtle:
    'bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-100 hover:bg-brand-100 focus-visible:ring-brand-500',
  danger:
    'bg-rose-600 text-white shadow-sm hover:bg-rose-700 focus-visible:ring-rose-500',
  'danger-soft':
    'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200 hover:bg-rose-100 focus-visible:ring-rose-400',
  ghost:
    'text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:ring-slate-300',
  white:
    'bg-white text-brand-700 shadow-sm hover:bg-brand-50 focus-visible:ring-white',
};

const buttonSizes = {
  xs: 'px-2.5 py-1.5 text-xs',
  sm: 'px-3 py-2 text-xs',
  md: 'px-4 py-2.5 text-sm',
  lg: 'px-5 py-3 text-sm',
  icon: 'p-2',
};

export function btn(variant = 'primary', size = 'md', extra = '') {
  return [
    buttonBase,
    buttonVariants[variant] || buttonVariants.primary,
    buttonSizes[size] || buttonSizes.md,
    extra,
  ]
    .filter(Boolean)
    .join(' ');
}

export function inputClass(hasError = false, extra = '') {
  return ['field-input', hasError ? 'field-input-error' : '', extra].filter(Boolean).join(' ');
}

export function badge(tone = 'slate', extra = '') {
  const tones = {
    slate: 'bg-slate-100 text-slate-700 ring-slate-200',
    blue: 'bg-brand-50 text-brand-700 ring-brand-200',
    emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    amber: 'bg-amber-50 text-amber-700 ring-amber-200',
    rose: 'bg-rose-50 text-rose-700 ring-rose-200',
    violet: 'bg-violet-50 text-violet-700 ring-violet-200',
  };
  return `inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${tones[tone] || tones.slate} ${extra}`;
}

export const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2';
