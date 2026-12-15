<script setup lang="ts">
import { computed, ref } from 'vue';
import { getDisplayMediaUrl } from '@/api/media';
import { DEFAULT_CONFIG } from '@/data/cases';
import type { SiteConfig } from '@/types/cms';

const props = defineProps<{
  config: SiteConfig;
}>();

const emit = defineEmits<{
  (e: 'swing'): void;
}>();

const rootEl = ref<HTMLElement | null>(null);

const badgeImageSrc = computed(() => getDisplayMediaUrl(props.config.badge_image_url));

const photoStyle = computed(() => {
  if (props.config.badge_photo_url && props.config.badge_photo_url.trim()) {
    const resolved = getDisplayMediaUrl(props.config.badge_photo_url);
    return {
      backgroundImage: resolved ? `url("${resolved}")` : 'none',
      backgroundSize: 'cover',
      backgroundPosition: 'center center',
    };
  }
  const rawCutout = props.config.hero_cutout_url?.trim() || '';
  const rawPlate = props.config.hero_plate_url?.trim() || '';
  const useCutout =
    Boolean(rawCutout) &&
    !(rawPlate && rawPlate !== DEFAULT_CONFIG.hero_plate_url && rawCutout === DEFAULT_CONFIG.hero_cutout_url);
  if (useCutout) {
    const cutout = getDisplayMediaUrl(rawCutout);
    return {
      backgroundImage: cutout ? `url("${cutout}")` : 'none',
      backgroundSize: '471px 313px',
      backgroundPosition: '-212px -16px',
    };
  }
  const plate = getDisplayMediaUrl(rawPlate);
  return {
    backgroundImage: plate ? `url("${plate}")` : 'none',
    backgroundSize: 'cover',
    backgroundPosition: 'center center',
  };
});

defineExpose({
  el: rootEl,
});
</script>

<template>
  <div ref="rootEl" class="badge">
    <img :src="badgeImageSrc" alt="Designer ID badge lanyard" draggable="false" />
    <div class="card">
      <h4>
        {{ config.badge_title_line1 }}<br />{{ config.badge_title_line2 }}
      </h4>
      <span class="yr">{{ config.badge_year }}</span>
      <div class="role">{{ config.badge_role }}</div>
      <div class="ph" :style="photoStyle" aria-hidden="true" />
      <div v-for="(row, idx) in config.badge_rows" :key="idx" class="row">
        <span>{{ row.label }}</span>
        <b>{{ row.value }}</b>
      </div>
    </div>
    <div class="hit" @pointerenter="emit('swing')" />
  </div>
</template>
