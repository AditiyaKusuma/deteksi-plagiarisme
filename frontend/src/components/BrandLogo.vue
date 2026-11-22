<script setup>
import { ShieldCheck } from 'lucide-vue-next';

defineProps({
  light: { type: Boolean, default: false },
  compact: { type: Boolean, default: false },
  subtitle: { type: String, default: '' },
});
</script>

<template>
  <RouterLink to="/" class="inline-flex items-center gap-3">
    <span
      class="grid h-10 w-10 shrink-0 place-items-center rounded-xl shadow-sm"
      :class="light ? 'bg-white/15 text-white ring-1 ring-white/25' : 'bg-brand-600 text-white'"
    >
      <ShieldCheck class="h-5 w-5" />
    </span>
    <span class="min-w-0">
      <span
        class="block text-sm font-bold tracking-tight"
        :class="light ? 'text-white' : 'text-slate-900'"
      >
        Deteksi Plagiarisme
      </span>
      <span
        v-if="!compact"
        class="block text-[11px] font-medium"
        :class="light ? 'text-brand-100' : 'text-slate-500'"
      >
        {{ subtitle || 'Proposal & Laporan Tugas Akhir' }}
      </span>
    </span>
  </RouterLink>
</template>
