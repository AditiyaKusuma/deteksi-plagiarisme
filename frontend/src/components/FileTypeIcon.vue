<script setup>
import { computed } from 'vue';
import { FileText, FileType2 } from 'lucide-vue-next';
import { fileKind } from '@/lib/format';

const props = defineProps({
  filename: { type: String, default: '' },
  size: { type: String, default: 'md' },
});

const kind = computed(() => fileKind(props.filename));
const sizeClass = computed(() => (props.size === 'sm' ? 'h-9 w-9 rounded-lg' : 'h-11 w-11 rounded-xl'));

const style = computed(() => {
  if (kind.value === 'pdf') return 'bg-rose-50 text-rose-600 ring-rose-100';
  if (kind.value === 'word') return 'bg-blue-50 text-blue-600 ring-blue-100';
  return 'bg-slate-100 text-slate-500 ring-slate-200';
});
</script>

<template>
  <span
    class="grid shrink-0 place-items-center ring-1 ring-inset"
    :class="[sizeClass, style]"
    :title="kind === 'pdf' ? 'PDF' : kind === 'word' ? 'Dokumen Word' : 'Dokumen'"
  >
    <FileType2 v-if="kind === 'word'" :class="size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'" />
    <FileText v-else :class="size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'" />
  </span>
</template>
