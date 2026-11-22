<script setup>
import { computed } from 'vue';
import { scoreLevel } from '@/lib/format';

const props = defineProps({
  score: { type: [Number, String], default: 0 },
  high: { type: Number, default: 50 },
  medium: { type: Number, default: 20 },
  showLabel: { type: Boolean, default: false },
});

const level = computed(() => scoreLevel(Number(props.score) || 0, props.high, props.medium));
</script>

<template>
  <span
    class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ring-1 ring-inset"
    :class="level.badge"
    :title="level.full"
  >
    <span class="h-1.5 w-1.5 rounded-full" :class="level.dot"></span>
    {{ Math.round(Number(score) || 0) }}%
    <span v-if="showLabel" class="font-semibold opacity-80">{{ level.label }}</span>
  </span>
</template>
