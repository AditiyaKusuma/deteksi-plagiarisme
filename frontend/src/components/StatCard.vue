<script setup>
import { computed } from 'vue';

const props = defineProps({
  label: { type: String, required: true },
  value: { type: [String, Number], default: '—' },
  hint: { type: String, default: '' },
  icon: { type: [Object, Function], default: null },
  tone: { type: String, default: 'blue' },
  loading: { type: Boolean, default: false },
});

const tones = {
  blue: 'bg-brand-50 text-brand-600 ring-brand-100',
  emerald: 'bg-emerald-50 text-emerald-600 ring-emerald-100',
  amber: 'bg-amber-50 text-amber-600 ring-amber-100',
  rose: 'bg-rose-50 text-rose-600 ring-rose-100',
  violet: 'bg-violet-50 text-violet-600 ring-violet-100',
  slate: 'bg-slate-100 text-slate-600 ring-slate-200',
};

const toneClass = computed(() => tones[props.tone] || tones.blue);
</script>

<template>
  <div class="card p-5">
    <div class="flex items-start justify-between gap-3">
      <p class="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{{ label }}</p>
      <span
        v-if="icon"
        class="grid h-9 w-9 shrink-0 place-items-center rounded-xl ring-1 ring-inset"
        :class="toneClass"
      >
        <component :is="icon" class="h-4 w-4" />
      </span>
    </div>

    <div class="mt-2">
      <div v-if="loading" class="h-8 w-20 animate-pulse rounded-lg bg-slate-200"></div>
      <p v-else class="text-2xl font-bold tracking-tight text-slate-900">{{ value }}</p>
    </div>

    <p v-if="hint" class="mt-1 text-xs leading-relaxed text-slate-500">{{ hint }}</p>
  </div>
</template>
