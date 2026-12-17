<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  downloadResumePdf,
  fetchResumePdfMeta,
  getDisplayMediaUrl,
  resumePdfMetaRef,
} from '@/api/media';
import { DEFAULT_CONFIG } from '@/data/cases';
import type { PortfolioCase, SiteConfig } from '@/types/cms';

const props = defineProps<{
  open: boolean;
  config: SiteConfig;
  cases: PortfolioCase[];
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'open-case', index: number): void;
}>();

const resume = computed(() => props.config.resume);
const wechatHandle = computed(() => resume.value.wechat || resume.value.telegram || '');

const portraitStyle = computed(() => {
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

const resumePdfMeta = resumePdfMetaRef;
const exportingPdf = ref(false);

onMounted(() => {
  void fetchResumePdfMeta();
});

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      void fetchResumePdfMeta();
    }
  }
);

async function handleExportPdf() {
  if (!resumePdfMeta.value || exportingPdf.value) return;
  exportingPdf.value = true;
  try {
    const fallbackName = `${(resume.value.name || 'resume').trim() || 'resume'}.pdf`;
    await downloadResumePdf(fallbackName);
  } catch (err) {
    console.error('Export resume PDF failed:', err);
  } finally {
    exportingPdf.value = false;
  }
}
</script>

<template>
  <Transition name="resume-fade">
    <div
      v-if="open"
      class="resume-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="个人简历"
      @click.self="emit('close')"
    >
      <div class="resume-sheet">
        <!-- Sticky editorial top bar -->
        <header class="resume-topbar">
          <div class="resume-brand">
            <span class="resume-wordmark">{{ config.wordmark }}</span>
            <span class="resume-sep" aria-hidden="true">/</span>
            <span class="resume-doc-label">个人简历</span>
          </div>
          <div class="resume-top-actions">
            <button
              v-if="resumePdfMeta"
              type="button"
              class="r-btn r-btn-ghost"
              :disabled="exportingPdf"
              @click="handleExportPdf"
            >
              {{ exportingPdf ? '正在导出…' : '导出简历 PDF' }}
            </button>
            <button type="button" class="r-btn r-btn-primary" @click="emit('close')">
              返回
            </button>
          </div>
        </header>

        <!-- Scrollable CV document -->
        <div class="resume-body">
          <!-- Profile Hero -->
          <section class="r-hero">
            <div class="r-portrait" :style="portraitStyle" aria-hidden="true" />
            <div class="r-identity">
              <div class="r-meta-line">
                <span>{{ resume.location }}</span>
                <span aria-hidden="true">·</span>
                <span>{{ resume.availability }}</span>
              </div>
              <h1 class="r-name">{{ resume.name }}</h1>
              <p class="r-role">{{ resume.role }}</p>
              <p class="r-summary">{{ resume.summary }}</p>

              <div class="r-contacts">
                <a v-if="resume.email" :href="`mailto:${resume.email}`" class="r-contact-item">
                  <span class="r-contact-k">邮箱</span>
                  <span class="r-contact-v">{{ resume.email }}</span>
                </a>
                <div v-if="wechatHandle" class="r-contact-item">
                  <span class="r-contact-k">微信</span>
                  <span class="r-contact-v">{{ wechatHandle }}</span>
                </div>
                <div v-if="resume.website" class="r-contact-item">
                  <span class="r-contact-k">个人网站</span>
                  <span class="r-contact-v">{{ resume.website }}</span>
                </div>
              </div>
            </div>
          </section>

          <!-- Work Experience -->
          <section v-if="resume.experience?.length" class="r-section">
            <div class="r-section-head">
              <h2 class="r-section-title">01. 工作经历</h2>
              <span class="r-section-sub">职业履历</span>
            </div>
            <div class="r-list">
              <article
                v-for="(exp, idx) in resume.experience"
                :key="idx"
                class="r-exp-item"
              >
                <div class="r-exp-period">{{ exp.period }}</div>
                <div class="r-exp-content">
                  <div class="r-exp-header">
                    <h3>{{ exp.role }}</h3>
                    <div class="r-exp-company">
                      <span>{{ exp.company }}</span>
                      <template v-if="exp.location">
                        <span aria-hidden="true">·</span>
                        <span>{{ exp.location }}</span>
                      </template>
                    </div>
                  </div>
                  <ul v-if="exp.highlights?.length" class="r-highlights">
                    <li v-for="(line, lIdx) in exp.highlights" :key="lIdx">
                      {{ line }}
                    </li>
                  </ul>
                </div>
              </article>
            </div>
          </section>

          <!-- Selected Portfolio Works (Interactive jump into Laptop Dive!) -->
          <section v-if="cases.length" class="r-section">
            <div class="r-section-head">
              <h2 class="r-section-title">02. 精选作品</h2>
              <span class="r-section-sub">点击条目直接进入笔记本演示</span>
            </div>
            <div class="r-works-list">
              <button
                v-for="(item, idx) in cases"
                :key="item.id"
                type="button"
                class="r-work-row"
                @click="emit('open-case', idx)"
              >
                <span class="r-work-idx">{{ String(idx + 1).padStart(2, '0') }}</span>
                <span class="r-work-main">
                  <span class="r-work-title">{{ item.title }}</span>
                  <span class="r-work-desc">{{ item.description }}</span>
                </span>
                <span class="r-work-meta">
                  <span>{{ item.client }}</span>
                  <span aria-hidden="true">·</span>
                  <span>{{ item.category }}</span>
                  <span aria-hidden="true">·</span>
                  <span class="r-num">{{ item.year }}</span>
                </span>
                <span class="r-work-arrow" aria-hidden="true">→</span>
              </button>
            </div>
          </section>

          <!-- Skills & Education + Awards Grid -->
          <div class="r-two-col">
            <section v-if="resume.skills?.length" class="r-section">
              <div class="r-section-head">
                <h2 class="r-section-title">03. 核心技能</h2>
                <span class="r-section-sub">专业能力</span>
              </div>
              <div class="r-skills-list">
                <div v-for="(group, idx) in resume.skills" :key="idx" class="r-skill-group">
                  <div class="r-skill-cat">{{ group.category }}</div>
                  <div class="r-skill-items">
                    {{ group.items.join(' · ') }}
                  </div>
                </div>
              </div>
            </section>

            <section class="r-section">
              <div class="r-section-head">
                <h2 class="r-section-title">04. 教育背景与荣誉</h2>
                <span class="r-section-sub">学历与奖项</span>
              </div>
              <div v-if="resume.education?.length" class="r-edu-list">
                <div v-for="(edu, idx) in resume.education" :key="idx" class="r-edu-item">
                  <div class="r-edu-period">{{ edu.period }}</div>
                  <div class="r-edu-degree">{{ edu.degree }}</div>
                  <div class="r-edu-school">{{ edu.school }}</div>
                  <div v-if="edu.detail" class="r-edu-detail">{{ edu.detail }}</div>
                </div>
              </div>
              <div v-if="resume.awards?.length" class="r-awards-list">
                <div v-for="(aw, idx) in resume.awards" :key="idx" class="r-award-row">
                  <span class="r-award-year">{{ aw.year }}</span>
                  <span class="r-award-title">{{ aw.title }}</span>
                  <span class="r-award-issuer">{{ aw.issuer }}</span>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.resume-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(7, 26, 18, 0.72);
  backdrop-filter: blur(8px);
  display: flex;
  justify-content: flex-end;
  user-select: text;
  -webkit-user-select: text;
  touch-action: auto;
}

.resume-sheet {
  width: min(920px, 100vw);
  height: 100%;
  background: #f9faf9;
  color: #0d0f0e;
  display: flex;
  flex-direction: column;
  box-shadow: -24px 0 60px rgba(0, 0, 0, 0.35);
  border-left: 1px solid rgba(17, 64, 44, 0.14);
}

.resume-topbar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 32px;
  background: #ffffff;
  border-bottom: 1px solid #e5eae7;
}

.resume-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.resume-wordmark {
  font-weight: 800;
  font-size: 15px;
  letter-spacing: 0.1em;
  color: #0b2f20;
  white-space: nowrap;
}

.resume-sep {
  color: #9aa8a0;
}

.resume-doc-label {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.12em;
  color: #53665c;
  white-space: nowrap;
}

.resume-top-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.r-btn {
  height: 34px;
  padding: 0 14px;
  font-family: 'Inter Tight', sans-serif;
  font-size: 13px;
  font-weight: 600;
  border-radius: 4px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.18s ease, color 0.18s ease, border-color 0.18s ease;
}

.r-btn-ghost {
  background: #fff;
  color: #1c2b24;
  border: 1px solid #d5ded9;
}

.r-btn-ghost:hover:not(:disabled) {
  background: #eef4f1;
  border-color: #b7c8bf;
}

.r-btn:disabled {
  opacity: 0.6;
  cursor: wait;
}

.r-btn-primary {
  background: #11402c;
  color: #fff;
  border: 1px solid #11402c;
}

.r-btn-primary:hover {
  background: #1a5a40;
}

.resume-body {
  flex: 1;
  overflow-y: auto;
  padding: 40px 40px 64px;
}

/* Profile Hero */
.r-hero {
  display: flex;
  gap: 28px;
  padding-bottom: 32px;
  border-bottom: 1px solid #dde4e0;
}

.r-portrait {
  width: 112px;
  height: 136px;
  flex-shrink: 0;
  border-radius: 6px;
  background-color: #dfe4e1;
  background-repeat: no-repeat;
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.08);
}

.r-identity {
  flex: 1;
  min-width: 0;
}

.r-meta-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  font-weight: 600;
  color: #1a5a40;
}

.r-name {
  margin: 6px 0 0;
  font-family: 'Inter Tight', sans-serif;
  font-size: 38px;
  font-weight: 800;
  line-height: 1.05;
  letter-spacing: -0.025em;
  color: #0d0f0e;
}

.r-role {
  margin: 6px 0 0;
  font-size: 17px;
  font-weight: 600;
  color: #3a4c43;
}

.r-summary {
  margin: 14px 0 0;
  font-size: 14.5px;
  line-height: 1.65;
  color: #37413c;
  max-width: 64ch;
}

.r-contacts {
  margin-top: 20px;
  display: flex;
  flex-wrap: wrap;
  gap: 20px 28px;
}

.r-contact-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  text-decoration: none;
  color: inherit;
}

.r-contact-k {
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.1em;
  color: #677970;
}

.r-contact-v {
  font-size: 13.5px;
  font-weight: 600;
  color: #0d0f0e;
}

a.r-contact-item:hover .r-contact-v {
  color: #11402c;
  text-decoration: underline;
}

/* Sections */
.r-section {
  margin-top: 36px;
}

.r-section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 10px;
  border-bottom: 1.5px solid #0d0f0e;
  margin-bottom: 20px;
}

.r-section-title {
  margin: 0;
  font-size: 16px;
  font-weight: 800;
  letter-spacing: -0.01em;
  color: #0d0f0e;
}

.r-section-sub {
  font-size: 12px;
  font-weight: 600;
  color: #607269;
}

/* Experience */
.r-list {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.r-exp-item {
  display: grid;
  grid-template-columns: 150px 1fr;
  gap: 20px;
  padding-bottom: 20px;
  border-bottom: 1px solid #e6ece9;
}

.r-exp-item:last-child {
  border-bottom: 0;
  padding-bottom: 0;
}

.r-exp-period {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: #54665d;
  font-variant-numeric: tabular-nums;
  padding-top: 3px;
}

.r-exp-header h3 {
  margin: 0;
  font-size: 16.5px;
  font-weight: 700;
  color: #0d0f0e;
}

.r-exp-company {
  margin-top: 3px;
  display: flex;
  gap: 6px;
  font-size: 13.5px;
  font-weight: 600;
  color: #1a5a40;
}

.r-highlights {
  margin: 10px 0 0;
  padding-left: 18px;
  font-size: 13.5px;
  line-height: 1.6;
  color: #3a4640;
}

.r-highlights li + li {
  margin-top: 5px;
}

/* Portfolio Works Quick Jump */
.r-works-list {
  display: flex;
  flex-direction: column;
}

.r-work-row {
  display: grid;
  grid-template-columns: 36px 1fr auto 20px;
  align-items: center;
  gap: 16px;
  width: 100%;
  padding: 14px 12px;
  background: transparent;
  border: 0;
  border-bottom: 1px solid #e3e9e6;
  text-align: left;
  cursor: pointer;
  color: inherit;
  transition: background-color 0.16s ease;
}

.r-work-row:hover {
  background: #edf5f1;
}

.r-work-idx {
  font-size: 12px;
  font-weight: 700;
  color: #1a5a40;
  font-variant-numeric: tabular-nums;
}

.r-work-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.r-work-title {
  font-family: 'Anton', sans-serif;
  font-size: 20px;
  letter-spacing: 0.01em;
  line-height: 1.1;
  color: #0d0f0e;
}

.r-work-desc {
  font-size: 12.5px;
  color: #4f5f57;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.r-work-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 700;
  color: #54665d;
  white-space: nowrap;
}

.r-num {
  font-variant-numeric: tabular-nums;
}

.r-work-arrow {
  font-size: 15px;
  font-weight: 700;
  color: #11402c;
}

/* Two Column Bottom */
.r-two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 36px;
}

.r-skills-list {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.r-skill-cat {
  font-size: 13px;
  font-weight: 700;
  color: #0d0f0e;
}

.r-skill-items {
  margin-top: 4px;
  font-size: 13.5px;
  line-height: 1.55;
  color: #44544c;
}

.r-edu-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-bottom: 20px;
}

.r-edu-period {
  font-size: 11.5px;
  font-weight: 700;
  color: #566960;
  font-variant-numeric: tabular-nums;
}

.r-edu-degree {
  margin-top: 2px;
  font-size: 14.5px;
  font-weight: 700;
  color: #0d0f0e;
}

.r-edu-school {
  font-size: 13px;
  font-weight: 600;
  color: #1a5a40;
}

.r-edu-detail {
  margin-top: 2px;
  font-size: 12.5px;
  color: #506158;
}

.r-awards-list {
  border-top: 1px solid #e3e9e6;
  padding-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.r-award-row {
  display: grid;
  grid-template-columns: 44px 1fr auto;
  gap: 10px;
  align-items: baseline;
  font-size: 12.5px;
}

.r-award-year {
  font-weight: 700;
  color: #1a5a40;
  font-variant-numeric: tabular-nums;
}

.r-award-title {
  font-weight: 600;
  color: #0d0f0e;
}

.r-award-issuer {
  font-size: 11.5px;
  color: #5e7067;
  white-space: nowrap;
}

/* Transitions */
.resume-fade-enter-active,
.resume-fade-leave-active {
  transition: opacity 0.28s ease;
}

.resume-fade-enter-active .resume-sheet,
.resume-fade-leave-active .resume-sheet {
  transition: transform 0.34s cubic-bezier(0.16, 1, 0.3, 1);
}

.resume-fade-enter-from,
.resume-fade-leave-to {
  opacity: 0;
}

.resume-fade-enter-from .resume-sheet,
.resume-fade-leave-to .resume-sheet {
  transform: translateX(48px);
}

@media (max-width: 760px) {
  .resume-topbar {
    padding: 12px 16px;
  }

  .resume-doc-label,
  .resume-sep {
    display: none;
  }

  .resume-body {
    padding: 24px 18px 48px;
  }

  .r-hero {
    flex-direction: column;
    gap: 16px;
  }

  .r-name {
    font-size: 30px;
  }

  .r-exp-item {
    grid-template-columns: 1fr;
    gap: 4px;
  }

  .r-work-row {
    grid-template-columns: 28px 1fr 18px;
  }

  .r-work-meta {
    display: none;
  }

  .r-two-col {
    grid-template-columns: 1fr;
    gap: 24px;
  }
}

@media print {
  .resume-backdrop {
    position: static;
    background: #fff;
  }

  .resume-sheet {
    width: 100%;
    box-shadow: none;
    border: 0;
  }

  .resume-topbar {
    display: none;
  }

  .resume-body {
    overflow: visible;
    padding: 0;
  }
}
</style>
