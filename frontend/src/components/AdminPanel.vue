<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import {
  createPortfolioCase,
  deletePortfolioCase,
  fetchSiteContent,
  fetchSiteOnlineStatus,
  loginAdminWithGoogle,
  logoutAdmin,
  removeResumePdfFile,
  reorderPortfolioCases,
  resetSiteDefaults,
  saveSiteConfig,
  setSiteOfflineStatus,
  siteOfflineRef,
  uploadMediaFile,
  uploadResumePdfFile,
  verifyAdmin,
  updatePortfolioCase,
} from '@/api/cms';
import {
  downloadResumePdf,
  fetchResumePdfMeta,
  getDisplayMediaUrl,
  resumePdfMetaRef,
} from '@/api/media';
import { DEFAULT_CONFIG } from '@/data/cases';
import { ADMIN_EMAIL, subscribeAuth } from '@/firebase';
import type { PortfolioCase, SiteConfig, SiteContentPayload } from '@/types/cms';

type AdminTab = 'hero' | 'badge' | 'transition' | 'cases' | 'resume';

const props = defineProps<{
  open: boolean;
  config: SiteConfig;
  cases: PortfolioCase[];
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'updated', payload: SiteContentPayload): void;
}>();

// Auth state (Firebase Google Auth)
const checkingAuth = ref(true);
const authenticated = ref(false);
const adminUsername = ref('');
const loginError = ref('');
const loginLoading = ref(false);
let unsubscribeAuth: (() => void) | null = null;

// Workspace state
const activeTab = ref<AdminTab>('hero');
const saving = ref(false);
const uploadingField = ref('');
const uploadProgress = ref(0);
const toast = ref<{ type: 'ok' | 'err'; text: string } | null>(null);
const confirmReset = ref(false);
const confirmDeleteId = ref<number | null>(null);
const resumePdfMeta = resumePdfMetaRef;
const deletingResumePdf = ref(false);
const siteOffline = siteOfflineRef;
const togglingSiteStatus = ref(false);

// Editable clones
const draftConfig = ref<SiteConfig>(cloneConfig(props.config));
const selectedCaseId = ref<number | null>(props.cases[0]?.id ?? null);
const caseForm = reactive({
  id: 0,
  title: '',
  client: '',
  category: '',
  year: '2026',
  desc_key: '',
  description: '',
  video_url: '',
  external_link: '',
});
const isCreatingCase = ref(false);
const hasHydratedCloud = ref(false);
const caseEditorRef = ref<HTMLElement | null>(null);
const caseTitleInputRef = ref<HTMLInputElement | null>(null);

let toastTimer: number | null = null;

function cloneConfig(c: SiteConfig): SiteConfig {
  const copy = JSON.parse(JSON.stringify(c)) as SiteConfig;
  if (copy.resume) {
    copy.resume.wechat = copy.resume.wechat ?? copy.resume.telegram ?? '';
  }
  return copy;
}

function showToast(type: 'ok' | 'err', text: string) {
  toast.value = { type, text };
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.value = null;
  }, 3200);
}

function selectCase(item: PortfolioCase) {
  isCreatingCase.value = false;
  confirmDeleteId.value = null;
  selectedCaseId.value = item.id;
  caseForm.id = item.id;
  caseForm.title = item.title;
  caseForm.client = item.client;
  caseForm.category = item.category;
  caseForm.year = item.year;
  caseForm.desc_key = item.desc_key;
  caseForm.description = item.description;
  caseForm.video_url = item.video_url;
  caseForm.external_link = item.external_link || '';
}

function syncDraftsFromPayload(payload: SiteContentPayload) {
  draftConfig.value = cloneConfig(payload.config);
  if (payload.cases.length && !isCreatingCase.value) {
    const found = payload.cases.find((c) => c.id === selectedCaseId.value) || payload.cases[0];
    if (found) selectCase(found);
  }
}

async function hydrateFromCloud() {
  void fetchResumePdfMeta();
  void fetchSiteOnlineStatus();
  try {
    const latest = await fetchSiteContent({ forceRefresh: true, strict: true });
    emit('updated', latest);
    syncDraftsFromPayload(latest);
    hasHydratedCloud.value = true;
  } catch {
    // Fallback to current props if Firestore is temporarily unreachable; never overwrite with defaults
    syncDraftsFromPayload({ config: props.config, cases: props.cases });
  }
}

async function startNewCase() {
  isCreatingCase.value = true;
  confirmDeleteId.value = null;
  selectedCaseId.value = null;
  caseForm.id = 0;
  caseForm.title = '';
  caseForm.client = '';
  caseForm.category = '';
  caseForm.year = String(new Date().getFullYear());
  caseForm.desc_key = '';
  caseForm.description = '';
  caseForm.video_url = '/media/vell-lookbook.mp4';
  caseForm.external_link = '';
  showToast('ok', '已进入新建作品模式，填写信息后点击「保存新作品」即可创建');
  await nextTick();
  caseEditorRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  caseTitleInputRef.value?.focus();
}

function cancelNewCase() {
  isCreatingCase.value = false;
  confirmDeleteId.value = null;
  if (props.cases.length) {
    selectCase(props.cases[0]);
  }
}

function ensureAuthSubscribed() {
  if (unsubscribeAuth) return;
  let firstAuthEvent = true;
  unsubscribeAuth = subscribeAuth((user) => {
    if (firstAuthEvent) {
      firstAuthEvent = false;
      return;
    }
    if (!user) {
      authenticated.value = false;
      hasHydratedCloud.value = false;
      adminUsername.value = '';
    } else if (props.open && !authenticated.value) {
      void checkSession();
    }
  });
}

watch(
  () => props.open,
  async (isOpen) => {
    if (!isOpen) {
      hasHydratedCloud.value = false;
      return;
    }
    ensureAuthSubscribed();
    syncDraftsFromPayload({ config: props.config, cases: props.cases });
    await checkSession();
  }
);

watch(
  () => [props.config, props.cases] as const,
  ([nextConfig, nextCases]) => {
    if (!props.open || !hasHydratedCloud.value) {
      syncDraftsFromPayload({ config: nextConfig, cases: nextCases });
    }
  },
  { deep: true }
);

const tabMeta = computed(() => {
  const map: Record<AdminTab, { label: string; desc: string }> = {
    hero: { label: '首页人物与视觉', desc: '编辑首页主图、人物抠图、笔记本底图、巨型字标与手写文案' },
    badge: { label: '工牌卡片信息', desc: '编辑挂绳工牌标题、年份、职位、证件头像及四行基础资料' },
    transition: { label: '转场视频管理', desc: '替换滚动推进到笔记本屏幕的 16:9 转场视频素材' },
    cases: { label: '作品集与视频', desc: '管理笔记本展示作品、票据卡片字段、简介与预览视频' },
    resume: { label: '个人简历编辑', desc: '维护个人简介、联系方式、工作经历、教育背景、技能与荣誉' },
  };
  return map[activeTab.value];
});

const badgePreviewPhotoStyle = computed(() => {
  const url = draftConfig.value.badge_photo_url?.trim();
  if (url) {
    const resolved = getDisplayMediaUrl(url);
    return {
      backgroundImage: resolved ? `url("${resolved}")` : 'none',
      backgroundSize: 'cover',
      backgroundPosition: 'center center',
    };
  }
  const rawCutout = draftConfig.value.hero_cutout_url?.trim() || '';
  const rawPlate = draftConfig.value.hero_plate_url?.trim() || '';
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

async function checkSession() {
  checkingAuth.value = true;
  try {
    const res = await verifyAdmin();
    authenticated.value = res.authenticated;
    adminUsername.value = res.user.email || res.user.username;
    if (res.authenticated) {
      await hydrateFromCloud();
    }
  } catch {
    authenticated.value = false;
  } finally {
    checkingAuth.value = false;
  }
}

async function handleGoogleLogin() {
  loginError.value = '';
  loginLoading.value = true;
  try {
    const res = await loginAdminWithGoogle();
    authenticated.value = true;
    adminUsername.value = res.user.email || res.user.username;
    await hydrateFromCloud();
    showToast('ok', `已登录云端后台（${res.user.email || res.user.username}）`);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Google 登录失败，请重试';
    if (rawMsg.includes('popup-closed-by-user')) {
      loginError.value = '已取消 Google 登录窗口，请重新点击登录。';
    } else if (rawMsg.includes('popup-blocked')) {
      loginError.value = '浏览器拦截了登录弹窗，请允许弹窗后重试。';
    } else {
      loginError.value = rawMsg;
    }
  } finally {
    loginLoading.value = false;
  }
}

async function handleLogout() {
  await logoutAdmin();
  authenticated.value = false;
  hasHydratedCloud.value = false;
  adminUsername.value = '';
  showToast('ok', '已安全退出登录');
}

async function handleSaveConfig() {
  saving.value = true;
  try {
    const toSave = cloneConfig(draftConfig.value);
    if (toSave.resume) {
      delete toSave.resume.telegram;
    }
    const payload = await saveSiteConfig(toSave);
    draftConfig.value = cloneConfig(payload.config);
    emit('updated', payload);
    showToast('ok', '已永久保存至云端数据库并同步至前台');
  } catch (err) {
    handleApiError(err, '保存失败');
  } finally {
    saving.value = false;
  }
}

async function handleSaveCase() {
  if (!caseForm.title.trim()) {
    showToast('err', '作品标题不能为空');
    return;
  }
  saving.value = true;
  try {
    let payload: SiteContentPayload & { case: PortfolioCase };
    if (isCreatingCase.value) {
      payload = await createPortfolioCase({
        title: caseForm.title,
        client: caseForm.client,
        category: caseForm.category,
        year: caseForm.year,
        desc_key: caseForm.desc_key,
        description: caseForm.description,
        video_url: caseForm.video_url,
        external_link: caseForm.external_link,
      });
      showToast('ok', '已新增作品集项目');
    } else {
      payload = await updatePortfolioCase(caseForm.id, {
        title: caseForm.title,
        client: caseForm.client,
        category: caseForm.category,
        year: caseForm.year,
        desc_key: caseForm.desc_key,
        description: caseForm.description,
        video_url: caseForm.video_url,
        external_link: caseForm.external_link,
      });
      showToast('ok', '作品信息已更新');
    }
    emit('updated', { config: payload.config, cases: payload.cases });
    selectCase(payload.case);
  } catch (err) {
    handleApiError(err, '保存作品失败');
  } finally {
    saving.value = false;
  }
}

async function handleDeleteCase(id: number) {
  saving.value = true;
  try {
    const payload = await deletePortfolioCase(id);
    emit('updated', payload);
    confirmDeleteId.value = null;
    if (payload.cases.length) selectCase(payload.cases[0]);
    showToast('ok', '作品已删除');
  } catch (err) {
    handleApiError(err, '删除失败');
  } finally {
    saving.value = false;
  }
}

async function handleMoveCase(idx: number, delta: -1 | 1) {
  const targetIdx = idx + delta;
  if (targetIdx < 0 || targetIdx >= props.cases.length) return;
  const ids = props.cases.map((c) => c.id);
  const [moved] = ids.splice(idx, 1);
  ids.splice(targetIdx, 0, moved);
  try {
    const payload = await reorderPortfolioCases(ids);
    emit('updated', payload);
    showToast('ok', '作品排序已更新');
  } catch (err) {
    handleApiError(err, '排序更新失败');
  }
}

async function handleUpload(
  e: Event,
  category: string,
  onUrl: (url: string) => void
) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  uploadingField.value = category;
  uploadProgress.value = 0;
  try {
    const res = await uploadMediaFile(file, category, (pct) => {
      uploadProgress.value = pct;
    });
    onUrl(res.url);
    const sizeLabel =
      res.size >= 1024 * 1024
        ? `${(res.size / (1024 * 1024)).toFixed(1)} MB`
        : `${Math.max(1, Math.round(res.size / 1024))} KB`;
    const saveAction =
      category === 'case_video'
        ? isCreatingCase.value
          ? '保存新作品'
          : '保存当前作品'
        : '保存更改';
    showToast('ok', `已上传至云端数据库（${sizeLabel}），点击右上角「${saveAction}」即可生效`);
  } catch (err) {
    handleApiError(err, '文件上传失败');
  } finally {
    uploadingField.value = '';
    uploadProgress.value = 0;
    input.value = '';
  }
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

async function handleUploadResumePdf(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  uploadingField.value = 'resume_pdf';
  uploadProgress.value = 0;
  try {
    const meta = await uploadResumePdfFile(file, (pct) => {
      uploadProgress.value = pct;
    });
    showToast(
      'ok',
      `简历 PDF 已上传生效（${meta.filename}，${formatFileSize(meta.size)}），前台已自动开启导出按钮`
    );
  } catch (err) {
    handleApiError(err, '简历 PDF 上传失败');
  } finally {
    uploadingField.value = '';
    uploadProgress.value = 0;
    input.value = '';
  }
}

async function handleDeleteResumePdf() {
  if (deletingResumePdf.value) return;
  deletingResumePdf.value = true;
  try {
    await removeResumePdfFile();
    showToast('ok', '已删除简历 PDF，前台已自动隐藏导出按钮');
  } catch (err) {
    handleApiError(err, '删除简历 PDF 失败');
  } finally {
    deletingResumePdf.value = false;
  }
}

async function handlePreviewResumePdf() {
  try {
    await downloadResumePdf();
  } catch (err) {
    handleApiError(err, '下载简历 PDF 失败');
  }
}

async function handleToggleSiteStatus() {
  if (togglingSiteStatus.value) return;
  togglingSiteStatus.value = true;
  const targetOffline = !siteOffline.value;
  try {
    await setSiteOfflineStatus(targetOffline);
    showToast(
      'ok',
      targetOffline
        ? '网站已下线：前台访客将看到维护提示页，后台 /admin 仍可正常访问'
        : '网站已恢复上线：前台访客现在可正常浏览'
    );
  } catch (err) {
    handleApiError(err, targetOffline ? '下线失败' : '恢复上线失败');
  } finally {
    togglingSiteStatus.value = false;
  }
}

async function handleResetDefaults() {
  saving.value = true;
  try {
    const payload = await resetSiteDefaults();
    draftConfig.value = cloneConfig(payload.config);
    emit('updated', payload);
    if (payload.cases.length) selectCase(payload.cases[0]);
    confirmReset.value = false;
    showToast('ok', '已恢复为初始默认素材与配置');
  } catch (err) {
    handleApiError(err, '重置失败');
  } finally {
    saving.value = false;
  }
}

function handleApiError(err: unknown, fallback: string) {
  const status = (err as { status?: number })?.status;
  if (status === 401) {
    authenticated.value = false;
    showToast('err', '登录状态已失效，请重新登录');
    return;
  }
  let msg = err instanceof Error ? err.message : fallback;
  if (msg.startsWith('{') && msg.includes('"operationType"')) {
    try {
      const parsed = JSON.parse(msg) as { error?: string };
      if (parsed.error?.includes('Missing or insufficient permissions')) {
        msg = '权限校验未通过，请确认已使用管理员 Google 账号登录。';
      } else if (parsed.error?.includes('Quota exceeded')) {
        msg = '云数据库今日免费额度已达上限，将于次日自动重置。';
      } else if (parsed.error) {
        msg = parsed.error;
      }
    } catch {
      // Keep original message
    }
  }
  if (
    msg.includes('network-request-failed') ||
    msg.includes('securetoken') ||
    msg.includes('Failed to fetch')
  ) {
    msg = '网络连接异常，无法刷新登录凭证或连接云端服务，请检查网络后重试。';
  }
  showToast('err', msg);
}

// Badge rows helpers
function addBadgeRow() {
  draftConfig.value.badge_rows.push({ label: 'FIELD', value: 'VALUE' });
}

function removeBadgeRow(idx: number) {
  draftConfig.value.badge_rows.splice(idx, 1);
}

// Resume helpers
function addExperience() {
  draftConfig.value.resume.experience.unshift({
    period: '2025 — 2026',
    role: '职位名称',
    company: '公司 / 工作室名称',
    location: '城市 / 远程',
    highlights: ['负责核心动效设计与前端交互落地。'],
  });
}

function removeExperience(idx: number) {
  draftConfig.value.resume.experience.splice(idx, 1);
}

function updateExpHighlights(idx: number, raw: string) {
  draftConfig.value.resume.experience[idx].highlights = raw
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

function addEducation() {
  draftConfig.value.resume.education.push({
    period: '2016 — 2020',
    degree: '专业与学位',
    school: '院校名称',
    detail: '',
  });
}

function removeEducation(idx: number) {
  draftConfig.value.resume.education.splice(idx, 1);
}

function addSkillGroup() {
  draftConfig.value.resume.skills.push({
    category: '技能分类',
    items: ['技能 A', '技能 B'],
  });
}

function removeSkillGroup(idx: number) {
  draftConfig.value.resume.skills.splice(idx, 1);
}

function updateSkillItems(idx: number, raw: string) {
  draftConfig.value.resume.skills[idx].items = raw
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function addAward() {
  draftConfig.value.resume.awards.unshift({
    year: '2026',
    title: '奖项名称',
    issuer: '颁发机构',
  });
}

function removeAward(idx: number) {
  draftConfig.value.resume.awards.splice(idx, 1);
}

onMounted(() => {
  if (props.open) {
    ensureAuthSubscribed();
    void checkSession();
  }
});

onBeforeUnmount(() => {
  if (unsubscribeAuth) unsubscribeAuth();
});
</script>

<template>
  <div v-if="open" class="adm-root" role="dialog" aria-modal="true" aria-label="内容管理后台">
    <!-- Toast -->
    <Transition name="toast-pop">
      <div v-if="toast" class="adm-toast" :class="toast.type === 'err' ? 'is-err' : 'is-ok'">
        {{ toast.text }}
      </div>
    </Transition>

    <!-- Checking auth -->
    <div v-if="checkingAuth" class="adm-auth-shell">
      <div class="adm-auth-card">
        <div class="adm-auth-sub">正在连接 Firebase 云数据库…</div>
      </div>
    </div>

    <!-- Login View -->
    <div v-else-if="!authenticated" class="adm-auth-shell">
      <div class="adm-auth-card">
        <div class="adm-auth-top">
          <div class="adm-auth-brand">{{ config.wordmark }} CMS</div>
          <button type="button" class="adm-link-btn" @click="emit('close')">返回网站</button>
        </div>
        <h1 class="adm-auth-title">云端内容管理登录</h1>
        <p class="adm-auth-sub">
          使用管理员 Google 账号登录，所有修改将实时永久保存至云端数据库（Firebase Firestore），部署重启后不会重置。
        </p>

        <div class="adm-auth-form">
          <div v-if="loginError" class="adm-error-box">{{ loginError }}</div>

          <button
            type="button"
            class="adm-btn-primary adm-btn-full"
            :disabled="loginLoading"
            @click="handleGoogleLogin"
          >
            {{ loginLoading ? '正在验证 Google 账号…' : '使用 Google 账号登录后台' }}
          </button>
        </div>

        <div class="adm-auth-hint">
          管理员账号：<code>{{ ADMIN_EMAIL }}</code> · 持久化引擎：Firebase Firestore
        </div>
      </div>
    </div>

    <!-- Authenticated Dashboard Workspace -->
    <div v-else class="adm-workspace">
      <!-- Left Sidebar -->
      <aside class="adm-sidebar">
        <div class="adm-side-header">
          <div class="adm-side-logo">{{ draftConfig.wordmark || 'PORTFOLIO' }}</div>
          <div class="adm-side-sub">Firebase Cloud CMS · 永久保存</div>
        </div>

        <nav class="adm-nav" aria-label="后台模块导航">
          <button
            type="button"
            class="adm-nav-item"
            :class="{ active: activeTab === 'hero' }"
            @click="activeTab = 'hero'"
          >
            <span>01. 首页人物与视觉</span>
          </button>
          <button
            type="button"
            class="adm-nav-item"
            :class="{ active: activeTab === 'badge' }"
            @click="activeTab = 'badge'"
          >
            <span>02. 工牌卡片信息</span>
          </button>
          <button
            type="button"
            class="adm-nav-item"
            :class="{ active: activeTab === 'transition' }"
            @click="activeTab = 'transition'"
          >
            <span>03. 转场视频管理</span>
          </button>
          <button
            type="button"
            class="adm-nav-item"
            :class="{ active: activeTab === 'cases' }"
            @click="activeTab = 'cases'"
          >
            <span>04. 作品集与视频</span>
            <span class="adm-nav-count">{{ cases.length }}</span>
          </button>
          <button
            type="button"
            class="adm-nav-item"
            :class="{ active: activeTab === 'resume' }"
            @click="activeTab = 'resume'"
          >
            <span>05. 个人简历 (CV)</span>
          </button>
        </nav>

        <div class="adm-side-footer">
          <div class="adm-user-row">
            <span>当前账号</span>
            <strong>{{ adminUsername }}</strong>
          </div>

          <div v-if="!confirmReset" class="adm-side-actions">
            <button type="button" class="adm-btn-subtle" @click="confirmReset = true">
              恢复默认数据
            </button>
            <button type="button" class="adm-btn-subtle" @click="handleLogout">
              退出登录
            </button>
          </div>
          <div v-else class="adm-confirm-box">
            <p>确认恢复全部内容与素材为初始默认状态？</p>
            <div class="adm-confirm-btns">
              <button type="button" class="adm-btn-danger" :disabled="saving" @click="handleResetDefaults">
                确认恢复
              </button>
              <button type="button" class="adm-btn-subtle" @click="confirmReset = false">
                取消
              </button>
            </div>
          </div>
        </div>
      </aside>

      <!-- Main Viewport -->
      <div class="adm-main">
        <!-- Sticky Top Bar -->
        <header class="adm-topbar">
          <div class="adm-breadcrumb">
            <span class="adm-crumb-root">后台管理</span>
            <span class="adm-crumb-sep">/</span>
            <span class="adm-crumb-cur">{{ tabMeta.label }}</span>
          </div>
          <div class="adm-top-right">
            <button
              type="button"
              class="adm-status-toggle"
              :class="siteOffline ? 'is-offline' : 'is-online'"
              :disabled="togglingSiteStatus"
              :title="siteOffline ? '当前已下线，点击恢复上线' : '当前已上线，点击下线网站'"
              @click="handleToggleSiteStatus"
            >
              <span class="adm-status-dot" aria-hidden="true" />
              <span>
                {{
                  togglingSiteStatus
                    ? '切换中…'
                    : siteOffline
                      ? '已下线 · 点击上线'
                      : '已上线 · 点击下线'
                }}
              </span>
            </button>
            <button type="button" class="adm-btn-outline" @click="emit('close')">
              返回网站预览
            </button>
            <button
              v-if="activeTab !== 'cases'"
              type="button"
              class="adm-btn-primary"
              :disabled="saving"
              @click="handleSaveConfig"
            >
              {{ saving ? '保存中…' : '保存更改' }}
            </button>
            <button
              v-else
              type="button"
              class="adm-btn-primary"
              :disabled="saving"
              @click="handleSaveCase"
            >
              {{ saving ? '保存中…' : isCreatingCase ? '保存新作品' : '保存当前作品' }}
            </button>
          </div>
        </header>

        <!-- Content Area -->
        <div class="adm-content">
          <div class="adm-section-intro">
            <h2>{{ tabMeta.label }}</h2>
            <p>{{ tabMeta.desc }}</p>
          </div>

          <!-- TAB 1: HERO & PERSON -->
          <div v-if="activeTab === 'hero'" class="adm-grid-stack">
            <section class="adm-panel">
              <h3>品牌字标与导航文案</h3>
              <div class="adm-form-2col">
                <label class="adm-field">
                  <span>页面标题 (Document Title)</span>
                  <input v-model="draftConfig.site_title" type="text" />
                </label>
                <label class="adm-field">
                  <span>背景巨型字标 (Wordmark)</span>
                  <input v-model="draftConfig.wordmark" type="text" placeholder="HALDOREN" />
                </label>
                <label class="adm-field">
                  <span>手写副标 (Handwriting)</span>
                  <input v-model="draftConfig.handwriting" type="text" placeholder="motion-design" />
                </label>
                <label class="adm-field">
                  <span>底部滚动提示文案</span>
                  <input v-model="draftConfig.scroll_hint" type="text" />
                </label>
              </div>
              <div class="adm-form-3col">
                <label class="adm-field">
                  <span>导航按钮 1（回首页）</span>
                  <input v-model="draftConfig.nav_studio" type="text" />
                </label>
                <label class="adm-field">
                  <span>导航按钮 2（进作品集）</span>
                  <input v-model="draftConfig.nav_portfolio" type="text" />
                </label>
                <label class="adm-field">
                  <span>导航按钮 3（个人简历）</span>
                  <input v-model="draftConfig.nav_resume" type="text" />
                </label>
              </div>
            </section>

            <section class="adm-panel">
              <h3>首页人物与场景素材（支持直传云数据库或填写 HTTPS 链接）</h3>
              <p class="adm-help-text">
                点击「上传图片」会自动优化压缩为 WebP（保留透明通道）并永久存入 Firebase 云数据库，上传后请点击右上角「保存更改」。替换首页底图时，若未上传配套透明抠图会自动隐藏默认旧人物抠图，避免画面重叠。
              </p>
              <div class="adm-media-grid">
                <!-- Hero Plate -->
                <div class="adm-media-item">
                  <div class="adm-media-head">
                    <strong>首页人物全景底图 (3:2)</strong>
                    <label class="adm-upload-btn">
                      {{ uploadingField === 'hero_plate' ? `上传中 ${uploadProgress}%` : '上传图片' }}
                      <input
                        type="file"
                        accept="image/*"
                        hidden
                        @change="
                          handleUpload($event, 'hero_plate', (u) => {
                            draftConfig.hero_plate_url = u;
                            if (draftConfig.hero_cutout_url === DEFAULT_CONFIG.hero_cutout_url) {
                              draftConfig.hero_cutout_url = '';
                            }
                          })
                        "
                      />
                    </label>
                  </div>
                  <div class="adm-img-box">
                    <img
                      v-if="getDisplayMediaUrl(draftConfig.hero_plate_url)"
                      :src="getDisplayMediaUrl(draftConfig.hero_plate_url)"
                      alt="首页底图预览"
                    />
                  </div>
                  <input v-model="draftConfig.hero_plate_url" type="text" class="adm-url-input" />
                </div>

                <!-- Hero Cutout -->
                <div class="adm-media-item">
                  <div class="adm-media-head">
                    <strong>前景透明抠图（可选，用于遮挡字标）</strong>
                    <div class="adm-media-actions">
                      <button
                        v-if="draftConfig.hero_cutout_url"
                        type="button"
                        class="adm-btn-subtle"
                        @click="draftConfig.hero_cutout_url = ''"
                      >
                        清空
                      </button>
                      <label class="adm-upload-btn">
                        {{ uploadingField === 'hero_cutout' ? `上传中 ${uploadProgress}%` : '上传图片' }}
                        <input
                          type="file"
                          accept="image/*"
                          hidden
                          @change="handleUpload($event, 'hero_cutout', (u) => (draftConfig.hero_cutout_url = u))"
                        />
                      </label>
                    </div>
                  </div>
                  <div class="adm-img-box adm-checker">
                    <img
                      v-if="getDisplayMediaUrl(draftConfig.hero_cutout_url)"
                      :src="getDisplayMediaUrl(draftConfig.hero_cutout_url)"
                      alt="人物抠图预览"
                    />
                    <span v-else class="adm-img-empty">未设置抠图（仅显示全景底图）</span>
                  </div>
                  <input
                    v-model="draftConfig.hero_cutout_url"
                    type="text"
                    class="adm-url-input"
                    placeholder="留空则不叠加前景抠图，避免与底图重叠"
                  />
                </div>

                <!-- Case Plate -->
                <div class="adm-media-item">
                  <div class="adm-media-head">
                    <strong>笔记本定格底图 (3:2)</strong>
                    <label class="adm-upload-btn">
                      {{ uploadingField === 'case_plate' ? `上传中 ${uploadProgress}%` : '上传图片' }}
                      <input
                        type="file"
                        accept="image/*"
                        hidden
                        @change="handleUpload($event, 'case_plate', (u) => (draftConfig.case_plate_url = u))"
                      />
                    </label>
                  </div>
                  <div class="adm-img-box">
                    <img
                      v-if="getDisplayMediaUrl(draftConfig.case_plate_url)"
                      :src="getDisplayMediaUrl(draftConfig.case_plate_url)"
                      alt="笔记本底图预览"
                    />
                  </div>
                  <input v-model="draftConfig.case_plate_url" type="text" class="adm-url-input" />
                </div>
              </div>
            </section>
          </div>

          <!-- TAB 2: BADGE CARD -->
          <div v-else-if="activeTab === 'badge'" class="adm-badge-split">
            <div class="adm-grid-stack">
              <section class="adm-panel">
                <h3>卡片主信息</h3>
                <div class="adm-form-2col">
                  <label class="adm-field">
                    <span>主标题第一行</span>
                    <input v-model="draftConfig.badge_title_line1" type="text" />
                  </label>
                  <label class="adm-field">
                    <span>主标题第二行</span>
                    <input v-model="draftConfig.badge_title_line2" type="text" />
                  </label>
                  <label class="adm-field">
                    <span>右上角年份</span>
                    <input v-model="draftConfig.badge_year" type="text" />
                  </label>
                  <label class="adm-field">
                    <span>职位副标题</span>
                    <input v-model="draftConfig.badge_role" type="text" />
                  </label>
                </div>

                <div class="adm-divider" />

                <h3>证件头像与挂绳素材</h3>
                <div class="adm-form-2col">
                  <div class="adm-field">
                    <span>卡片证件照（留空则自动裁切首页人物抠图）</span>
                    <div class="adm-inline-upload">
                      <input
                        v-model="draftConfig.badge_photo_url"
                        type="text"
                        placeholder="留空使用人物抠图裁切，或点击右侧上传"
                      />
                      <label class="adm-upload-btn">
                        {{ uploadingField === 'badge_photo' ? `上传中 ${uploadProgress}%` : '上传头像' }}
                        <input
                          type="file"
                          accept="image/*"
                          hidden
                          @change="handleUpload($event, 'badge_photo', (u) => (draftConfig.badge_photo_url = u))"
                        />
                      </label>
                      <button
                        v-if="draftConfig.badge_photo_url"
                        type="button"
                        class="adm-btn-subtle"
                        @click="draftConfig.badge_photo_url = ''"
                      >
                        还原抠图
                      </button>
                    </div>
                  </div>
                  <div class="adm-field">
                    <span>挂绳卡套背景图 (PNG/WebP)</span>
                    <div class="adm-inline-upload">
                      <input v-model="draftConfig.badge_image_url" type="text" />
                      <label class="adm-upload-btn">
                        {{ uploadingField === 'badge_sleeve' ? `上传中 ${uploadProgress}%` : '上传挂绳' }}
                        <input
                          type="file"
                          accept="image/*"
                          hidden
                          @change="handleUpload($event, 'badge_sleeve', (u) => (draftConfig.badge_image_url = u))"
                        />
                      </label>
                    </div>
                  </div>
                </div>
              </section>

              <section class="adm-panel">
                <div class="adm-panel-head">
                  <h3>卡片明细字段</h3>
                  <button type="button" class="adm-btn-outline" @click="addBadgeRow">
                    + 新增一行
                  </button>
                </div>
                <div class="adm-rows-editor">
                  <div v-for="(row, idx) in draftConfig.badge_rows" :key="idx" class="adm-row-line">
                    <input v-model="row.label" type="text" placeholder="标签如 NAME" class="adm-row-k" />
                    <input v-model="row.value" type="text" placeholder="内容如 E. HALDOREN" class="adm-row-v" />
                    <button
                      type="button"
                      class="adm-icon-del"
                      title="删除该行"
                      @click="removeBadgeRow(idx)"
                    >
                      删除
                    </button>
                  </div>
                </div>
              </section>
            </div>

            <!-- Live Designer Card Preview -->
            <aside class="adm-preview-panel">
              <div class="adm-preview-label">工牌卡片实时预览</div>
              <div class="adm-card-stage">
                <div class="adm-live-card">
                  <h4>{{ draftConfig.badge_title_line1 }}<br />{{ draftConfig.badge_title_line2 }}</h4>
                  <span class="yr">{{ draftConfig.badge_year }}</span>
                  <div class="role">{{ draftConfig.badge_role }}</div>
                  <div class="ph" :style="badgePreviewPhotoStyle" />
                  <div v-for="(row, idx) in draftConfig.badge_rows" :key="idx" class="row">
                    <span>{{ row.label }}</span>
                    <b>{{ row.value }}</b>
                  </div>
                </div>
              </div>
            </aside>
          </div>

          <!-- TAB 3: TRANSITION VIDEO -->
          <div v-else-if="activeTab === 'transition'" class="adm-grid-stack">
            <section class="adm-panel">
              <div class="adm-panel-head">
                <h3>镜头推入转场视频 (16:9 MP4 / WebM，云端直传 ≤ 20 MB)</h3>
                <label class="adm-btn-primary adm-upload-primary">
                  {{
                    uploadingField === 'transition_video'
                      ? `正在上传云端 ${uploadProgress}%`
                      : '上传新转场视频'
                  }}
                  <input
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime"
                    hidden
                    @change="
                      handleUpload($event, 'transition_video', (u) => (draftConfig.transition_video_url = u))
                    "
                  />
                </label>
              </div>
              <p class="adm-help-text">
                首帧建议与首页人物 16:9 画面一致，尾帧与笔记本定格底图一致。视频将自动分片永久存入 Firebase 云数据库，前台首次加载后会缓存到本地浏览器实现秒开；也支持直接填写外部 HTTPS 视频链接。
              </p>

              <div class="adm-video-frame">
                <video
                  :key="getDisplayMediaUrl(draftConfig.transition_video_url) || draftConfig.transition_video_url"
                  :src="getDisplayMediaUrl(draftConfig.transition_video_url)"
                  controls
                  muted
                  playsinline
                />
              </div>

              <label class="adm-field">
                <span>转场视频地址（云端资产 ID 或 HTTPS 链接）</span>
                <input v-model="draftConfig.transition_video_url" type="text" />
              </label>
            </section>
          </div>

          <!-- TAB 4: PORTFOLIO CASES & VIDEOS -->
          <div v-else-if="activeTab === 'cases'" class="adm-cases-split">
            <!-- Left List -->
            <section class="adm-panel adm-cases-list-panel">
              <div class="adm-panel-head">
                <h3>作品列表 ({{ cases.length }})</h3>
                <button
                  type="button"
                  class="adm-btn-primary adm-btn-sm"
                  :disabled="saving"
                  @click="startNewCase"
                >
                  + 新增作品
                </button>
              </div>

              <div class="adm-case-list">
                <div
                  v-if="isCreatingCase"
                  class="adm-case-row active is-draft"
                  @click="caseTitleInputRef?.focus()"
                >
                  <div class="adm-case-num">NEW</div>
                  <div class="adm-case-info">
                    <strong>{{ caseForm.title.trim() || '未命名新作品（草稿）' }}</strong>
                    <span>{{ caseForm.client.trim() || '待填写客户/品牌' }} · {{ caseForm.year || '2026' }}</span>
                  </div>
                  <button
                    type="button"
                    class="adm-ord-btn"
                    title="取消新建"
                    @click.stop="cancelNewCase"
                  >
                    ×
                  </button>
                </div>

                <div
                  v-for="(item, idx) in cases"
                  :key="item.id"
                  class="adm-case-row"
                  :class="{ active: !isCreatingCase && selectedCaseId === item.id }"
                  @click="selectCase(item)"
                >
                  <div class="adm-case-num">{{ String(idx + 1).padStart(2, '0') }}</div>
                  <div class="adm-case-info">
                    <strong>{{ item.title }}</strong>
                    <span>{{ item.client }} · {{ item.year }}</span>
                  </div>
                  <div class="adm-case-order" @click.stop>
                    <button
                      type="button"
                      class="adm-ord-btn"
                      :disabled="idx === 0"
                      title="上移"
                      @click="handleMoveCase(idx, -1)"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      class="adm-ord-btn"
                      :disabled="idx === cases.length - 1"
                      title="下移"
                      @click="handleMoveCase(idx, 1)"
                    >
                      ↓
                    </button>
                  </div>
                </div>
              </div>
            </section>

            <!-- Right Case Editor -->
            <section
              ref="caseEditorRef"
              class="adm-panel"
              :class="{ 'is-creating': isCreatingCase }"
            >
              <div class="adm-panel-head">
                <h3>{{ isCreatingCase ? '新建作品集案例' : `编辑作品：${caseForm.title}` }}</h3>
                <button
                  v-if="isCreatingCase"
                  type="button"
                  class="adm-btn-subtle"
                  @click="cancelNewCase"
                >
                  取消新建
                </button>
                <div v-else-if="cases.length > 1" class="adm-del-wrap">
                  <button
                    v-if="confirmDeleteId !== caseForm.id"
                    type="button"
                    class="adm-btn-danger-ghost"
                    @click="confirmDeleteId = caseForm.id"
                  >
                    删除作品
                  </button>
                  <div v-else class="adm-confirm-inline">
                    <span>确认删除？</span>
                    <button
                      type="button"
                      class="adm-btn-danger"
                      :disabled="saving"
                      @click="handleDeleteCase(caseForm.id)"
                    >
                      确定
                    </button>
                    <button
                      type="button"
                      class="adm-btn-subtle"
                      @click="confirmDeleteId = null"
                    >
                      取消
                    </button>
                  </div>
                </div>
              </div>

              <div v-if="isCreatingCase" class="adm-create-banner">
                当前正在创建新作品：填写标题与信息、上传或指定演示视频后，点击下方或右上角「保存新作品」即可同步至前台。
              </div>

              <div class="adm-form-2col">
                <label class="adm-field">
                  <span>票据大标题 (Ticket Title) *</span>
                  <input
                    ref="caseTitleInputRef"
                    v-model="caseForm.title"
                    type="text"
                    placeholder="请输入作品标题，例如：BRAND REEL"
                  />
                </label>
                <label class="adm-field">
                  <span>左侧索引标识 (Description Key)</span>
                  <input v-model="caseForm.desc_key" type="text" placeholder="留空将自动生成 // 标题" />
                </label>
              </div>

              <div class="adm-form-3col">
                <label class="adm-field">
                  <span>票据第 1 行（客户 / 品牌）</span>
                  <input v-model="caseForm.client" type="text" placeholder="例如：STUDIO VELL" />
                </label>
                <label class="adm-field">
                  <span>票据第 2 行（项目类型）</span>
                  <input v-model="caseForm.category" type="text" placeholder="例如：MOTION / WEB" />
                </label>
                <label class="adm-field">
                  <span>票据第 3 行（年份）</span>
                  <input v-model="caseForm.year" type="text" placeholder="2026" />
                </label>
              </div>

              <label class="adm-field">
                <span>左侧作品简介文案</span>
                <textarea
                  v-model="caseForm.description"
                  rows="3"
                  placeholder="简要介绍作品创意、动效或交互亮点…"
                />
              </label>

              <label class="adm-field">
                <span>外部链接（可选）</span>
                <input v-model="caseForm.external_link" type="text" placeholder="https://..." />
              </label>

              <div class="adm-divider" />

              <div class="adm-panel-head">
                <h3>笔记本屏幕演示视频 (16:9 MP4 / WebM，云端直传 ≤ 20 MB)</h3>
                <label class="adm-upload-btn">
                  {{
                    uploadingField === 'case_video'
                      ? `上传中 ${uploadProgress}%`
                      : '上传作品视频'
                  }}
                  <input
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime"
                    hidden
                    @change="handleUpload($event, 'case_video', (u) => (caseForm.video_url = u))"
                  />
                </label>
              </div>
              <p class="adm-help-text">
                支持直接上传 ≤ 20 MB 的 MP4 / WebM 视频并永久保存至云端数据库，或直接粘贴外部 HTTPS 视频地址。
              </p>

              <div class="adm-video-frame adm-video-sm">
                <video
                  :key="getDisplayMediaUrl(caseForm.video_url) || caseForm.video_url"
                  :src="getDisplayMediaUrl(caseForm.video_url)"
                  controls
                  muted
                  loop
                  playsinline
                />
              </div>

              <label class="adm-field">
                <span>作品视频地址（云端资产 ID 或 HTTPS 链接）</span>
                <input v-model="caseForm.video_url" type="text" />
              </label>

              <div class="adm-case-footer">
                <button
                  v-if="isCreatingCase"
                  type="button"
                  class="adm-btn-outline"
                  :disabled="saving"
                  @click="cancelNewCase"
                >
                  取消新建
                </button>
                <button
                  type="button"
                  class="adm-btn-primary"
                  :disabled="saving"
                  @click="handleSaveCase"
                >
                  {{ saving ? '保存中…' : isCreatingCase ? '保存新作品' : '保存当前作品' }}
                </button>
              </div>
            </section>
          </div>

          <!-- TAB 5: PERSONAL RESUME / CV -->
          <div v-else-if="activeTab === 'resume'" class="adm-grid-stack">
            <section class="adm-panel">
              <div class="adm-panel-head">
                <h3>简历 PDF 文件（前台导出）</h3>
                <div class="adm-media-actions">
                  <button
                    v-if="resumePdfMeta"
                    type="button"
                    class="adm-btn-subtle"
                    @click="handlePreviewResumePdf"
                  >
                    下载测试
                  </button>
                  <button
                    v-if="resumePdfMeta"
                    type="button"
                    class="adm-icon-del"
                    :disabled="deletingResumePdf"
                    @click="handleDeleteResumePdf"
                  >
                    {{ deletingResumePdf ? '删除中…' : '删除 PDF' }}
                  </button>
                  <label class="adm-upload-btn">
                    {{
                      uploadingField === 'resume_pdf'
                        ? `上传中 ${uploadProgress}%`
                        : resumePdfMeta
                          ? '替换 PDF'
                          : '上传简历 PDF'
                    }}
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      hidden
                      @change="handleUploadResumePdf"
                    />
                  </label>
                </div>
              </div>
              <p class="adm-help-text">
                上传 PDF 文件后会立即存入云端数据库并生效（无需额外保存），前台点击「导出简历 PDF」将直接下载该文件；未上传或删除后，前台会自动隐藏导出按钮。
              </p>
              <div v-if="resumePdfMeta" class="adm-pdf-box">
                <div class="adm-pdf-badge">PDF</div>
                <div class="adm-pdf-meta">
                  <strong>{{ resumePdfMeta.filename }}</strong>
                  <span>{{ formatFileSize(resumePdfMeta.size) }} · 已开启前台导出</span>
                </div>
              </div>
              <div v-else class="adm-pdf-empty">
                暂未上传简历 PDF（前台导出按钮当前已隐藏）
              </div>
            </section>

            <section class="adm-panel">
              <h3>个人基础资料</h3>
              <div class="adm-form-2col">
                <label class="adm-field">
                  <span>姓名</span>
                  <input v-model="draftConfig.resume.name" type="text" />
                </label>
                <label class="adm-field">
                  <span>头衔 / 方向</span>
                  <input v-model="draftConfig.resume.role" type="text" />
                </label>
                <label class="adm-field">
                  <span>所在城市 / 工作方式</span>
                  <input v-model="draftConfig.resume.location" type="text" />
                </label>
                <label class="adm-field">
                  <span>当前求职 / 合作状态</span>
                  <input v-model="draftConfig.resume.availability" type="text" />
                </label>
                <label class="adm-field">
                  <span>联系邮箱</span>
                  <input v-model="draftConfig.resume.email" type="text" />
                </label>
                <label class="adm-field">
                  <span>微信</span>
                  <input v-model="draftConfig.resume.wechat" type="text" />
                </label>
                <label class="adm-field">
                  <span>个人网站</span>
                  <input v-model="draftConfig.resume.website" type="text" />
                </label>
              </div>
              <label class="adm-field">
                <span>个人简介</span>
                <textarea v-model="draftConfig.resume.summary" rows="3" />
              </label>
            </section>

            <section class="adm-panel">
              <div class="adm-panel-head">
                <h3>工作经历</h3>
                <button type="button" class="adm-btn-outline" @click="addExperience">
                  + 新增经历
                </button>
              </div>
              <div class="adm-repeat-list">
                <div
                  v-for="(exp, idx) in draftConfig.resume.experience"
                  :key="idx"
                  class="adm-repeat-item"
                >
                  <div class="adm-repeat-head">
                    <strong>经历 #{{ idx + 1 }}</strong>
                    <button type="button" class="adm-icon-del" @click="removeExperience(idx)">
                      删除
                    </button>
                  </div>
                  <div class="adm-form-2col">
                    <label class="adm-field">
                      <span>时间段</span>
                      <input v-model="exp.period" type="text" />
                    </label>
                    <label class="adm-field">
                      <span>职位</span>
                      <input v-model="exp.role" type="text" />
                    </label>
                    <label class="adm-field">
                      <span>公司 / 团队</span>
                      <input v-model="exp.company" type="text" />
                    </label>
                    <label class="adm-field">
                      <span>地点</span>
                      <input v-model="exp.location" type="text" />
                    </label>
                  </div>
                  <label class="adm-field">
                    <span>工作亮点（每行一条）</span>
                    <textarea
                      :value="exp.highlights.join('\n')"
                      rows="3"
                      @input="updateExpHighlights(idx, ($event.target as HTMLTextAreaElement).value)"
                    />
                  </label>
                </div>
              </div>
            </section>

            <section class="adm-panel">
              <div class="adm-panel-head">
                <h3>核心技能分组</h3>
                <button type="button" class="adm-btn-outline" @click="addSkillGroup">
                  + 新增技能组
                </button>
              </div>
              <div class="adm-rows-editor">
                <div
                  v-for="(sg, idx) in draftConfig.resume.skills"
                  :key="idx"
                  class="adm-row-line"
                >
                  <input v-model="sg.category" type="text" placeholder="分类名称" class="adm-row-k" />
                  <input
                    :value="sg.items.join(', ')"
                    type="text"
                    placeholder="用逗号分隔技能项"
                    class="adm-row-v"
                    @input="updateSkillItems(idx, ($event.target as HTMLInputElement).value)"
                  />
                  <button type="button" class="adm-icon-del" @click="removeSkillGroup(idx)">
                    删除
                  </button>
                </div>
              </div>
            </section>

            <div class="adm-form-2col">
              <section class="adm-panel">
                <div class="adm-panel-head">
                  <h3>教育背景</h3>
                  <button type="button" class="adm-btn-outline" @click="addEducation">
                    + 新增教育
                  </button>
                </div>
                <div class="adm-repeat-list">
                  <div
                    v-for="(edu, idx) in draftConfig.resume.education"
                    :key="idx"
                    class="adm-repeat-item"
                  >
                    <div class="adm-repeat-head">
                      <strong>教育 #{{ idx + 1 }}</strong>
                      <button type="button" class="adm-icon-del" @click="removeEducation(idx)">
                        删除
                      </button>
                    </div>
                    <label class="adm-field">
                      <span>时间段</span>
                      <input v-model="edu.period" type="text" />
                    </label>
                    <label class="adm-field">
                      <span>专业与学位</span>
                      <input v-model="edu.degree" type="text" />
                    </label>
                    <label class="adm-field">
                      <span>学校名称</span>
                      <input v-model="edu.school" type="text" />
                    </label>
                    <label class="adm-field">
                      <span>补充说明</span>
                      <input v-model="edu.detail" type="text" />
                    </label>
                  </div>
                </div>
              </section>

              <section class="adm-panel">
                <div class="adm-panel-head">
                  <h3>奖项与荣誉</h3>
                  <button type="button" class="adm-btn-outline" @click="addAward">
                    + 新增奖项
                  </button>
                </div>
                <div class="adm-repeat-list">
                  <div
                    v-for="(aw, idx) in draftConfig.resume.awards"
                    :key="idx"
                    class="adm-repeat-item"
                  >
                    <div class="adm-repeat-head">
                      <strong>奖项 #{{ idx + 1 }}</strong>
                      <button type="button" class="adm-icon-del" @click="removeAward(idx)">
                        删除
                      </button>
                    </div>
                    <div class="adm-form-2col">
                      <label class="adm-field">
                        <span>年份</span>
                        <input v-model="aw.year" type="text" />
                      </label>
                      <label class="adm-field">
                        <span>机构</span>
                        <input v-model="aw.issuer" type="text" />
                      </label>
                    </div>
                    <label class="adm-field">
                      <span>奖项名称</span>
                      <input v-model="aw.title" type="text" />
                    </label>
                  </div>
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.adm-root {
  position: fixed;
  inset: 0;
  z-index: 80;
  background: #f4f6f5;
  color: #111815;
  font-family: 'Inter Tight', -apple-system, BlinkMacSystemFont, sans-serif;
  user-select: text;
  -webkit-user-select: text;
  touch-action: auto;
}

/* Toast */
.adm-toast {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 100;
  padding: 11px 16px;
  border-radius: 6px;
  font-size: 13.5px;
  font-weight: 600;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.18);
}

.adm-toast.is-ok {
  background: #11402c;
  color: #fff;
}

.adm-toast.is-err {
  background: #b91c1c;
  color: #fff;
}

.toast-pop-enter-active,
.toast-pop-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.toast-pop-enter-from,
.toast-pop-leave-to {
  opacity: 0;
  transform: translateY(10px);
}

/* Auth Screen */
.adm-auth-shell {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: linear-gradient(160deg, #0b2f20 0%, #144a34 60%, #1d6247 100%);
}

.adm-auth-card {
  width: min(420px, 100%);
  background: #ffffff;
  border-radius: 8px;
  padding: 32px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.35);
}

.adm-auth-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 18px;
}

.adm-auth-brand {
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.12em;
  color: #11402c;
}

.adm-link-btn {
  background: transparent;
  border: 0;
  color: #4f6359;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.adm-link-btn:hover {
  color: #11402c;
  text-decoration: underline;
}

.adm-auth-title {
  margin: 0;
  font-size: 24px;
  font-weight: 800;
  letter-spacing: -0.02em;
  color: #0d0f0e;
}

.adm-auth-sub {
  margin: 8px 0 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: #52635a;
}

.adm-auth-form {
  margin-top: 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.adm-error-box {
  padding: 10px 12px;
  border-radius: 5px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #b91c1c;
  font-size: 13px;
  font-weight: 600;
}

.adm-auth-hint {
  margin-top: 20px;
  padding-top: 14px;
  border-top: 1px solid #e7ece9;
  font-size: 12px;
  color: #5a6c63;
}

.adm-auth-hint code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-weight: 700;
  color: #11402c;
}

/* Workspace Layout */
.adm-workspace {
  display: grid;
  grid-template-columns: 248px 1fr;
  width: 100%;
  height: 100%;
}

.adm-sidebar {
  background: #0d2b1e;
  color: #e6efe9;
  display: flex;
  flex-direction: column;
  border-right: 1px solid rgba(255, 255, 255, 0.08);
  overflow-y: auto;
}

.adm-side-header {
  padding: 22px 20px 18px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}

.adm-side-logo {
  font-size: 17px;
  font-weight: 800;
  letter-spacing: 0.12em;
  color: #ffffff;
}

.adm-side-sub {
  margin-top: 4px;
  font-size: 11.5px;
  color: #93b5a4;
}

.adm-nav {
  flex: 1;
  padding: 14px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.adm-nav-item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  background: transparent;
  border: 0;
  border-radius: 5px;
  color: #c9ddd2;
  font-size: 13.5px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.adm-nav-item:hover {
  background: rgba(255, 255, 255, 0.07);
  color: #fff;
}

.adm-nav-item.active {
  background: #1a5a40;
  color: #ffffff;
}

.adm-nav-count {
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  opacity: 0.85;
}

.adm-side-footer {
  padding: 16px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.adm-user-row {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: #9ab9a8;
}

.adm-user-row strong {
  color: #fff;
}

.adm-side-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.adm-confirm-box {
  background: rgba(0, 0, 0, 0.25);
  padding: 10px;
  border-radius: 5px;
}

.adm-confirm-box p {
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 1.4;
  color: #f3f7f5;
}

.adm-confirm-btns {
  display: flex;
  gap: 6px;
}

/* Main Area */
.adm-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  height: 100%;
  overflow: hidden;
}

.adm-topbar {
  flex-shrink: 0;
  height: 58px;
  padding: 0 28px;
  background: #ffffff;
  border-bottom: 1px solid #dfe6e2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.adm-breadcrumb {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
}

.adm-crumb-root {
  color: #64756c;
  font-weight: 600;
}

.adm-crumb-sep {
  color: #a4b2aa;
}

.adm-crumb-cur {
  color: #0d0f0e;
  font-weight: 700;
}

.adm-top-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.adm-content {
  flex: 1;
  overflow-y: auto;
  padding: 28px 32px 64px;
}

.adm-section-intro {
  margin-bottom: 22px;
}

.adm-section-intro h2 {
  margin: 0;
  font-size: 22px;
  font-weight: 800;
  letter-spacing: -0.02em;
  color: #0d0f0e;
}

.adm-section-intro p {
  margin: 4px 0 0;
  font-size: 13.5px;
  color: #55665d;
}

/* Panels & Forms */
.adm-grid-stack {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.adm-panel {
  background: #ffffff;
  border: 1px solid #dfe6e2;
  border-radius: 6px;
  padding: 22px 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.adm-panel h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: #0d0f0e;
}

.adm-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.adm-form-2col {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 18px;
}

.adm-form-3col {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px 16px;
}

.adm-form-4col {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px 14px;
}

.adm-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.adm-field > span {
  font-size: 12px;
  font-weight: 600;
  color: #46574f;
}

.adm-field input,
.adm-field textarea,
.adm-url-input,
.adm-row-line input {
  width: 100%;
  padding: 8px 11px;
  border: 1px solid #cfd9d3;
  border-radius: 4px;
  background: #fff;
  color: #0d0f0e;
  font-family: inherit;
  font-size: 13.5px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.adm-field input:focus,
.adm-field textarea:focus,
.adm-url-input:focus,
.adm-row-line input:focus {
  outline: none;
  border-color: #11402c;
  box-shadow: 0 0 0 2px rgba(17, 64, 44, 0.14);
}

.adm-divider {
  height: 1px;
  background: #e7edea;
  margin: 4px 0;
}

.adm-help-text {
  margin: -6px 0 0;
  font-size: 13px;
  line-height: 1.5;
  color: #5a6c63;
}

/* Buttons */
.adm-btn-primary,
.adm-btn-outline,
.adm-btn-subtle,
.adm-btn-danger,
.adm-btn-danger-ghost,
.adm-upload-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 35px;
  padding: 0 14px;
  border-radius: 4px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, border-color 0.15s ease, opacity 0.15s ease;
}

.adm-btn-primary {
  background: #11402c;
  color: #fff;
  border: 1px solid #11402c;
}

.adm-btn-primary:hover:not(:disabled) {
  background: #1a5a40;
}

.adm-btn-primary:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.adm-btn-full {
  width: 100%;
  height: 40px;
}

.adm-btn-outline {
  background: #fff;
  color: #11402c;
  border: 1px solid #c6d4cc;
}

.adm-btn-outline:hover {
  background: #eef5f1;
}

.adm-btn-subtle {
  background: rgba(255, 255, 255, 0.1);
  color: #e4efe9;
  border: 1px solid rgba(255, 255, 255, 0.14);
  height: 31px;
  padding: 0 10px;
  font-size: 12px;
}

.adm-panel .adm-btn-subtle {
  background: #f1f5f3;
  color: #2c3d34;
  border-color: #d6e0da;
}

.adm-btn-danger {
  background: #dc2626;
  color: #fff;
  border: 1px solid #dc2626;
  height: 31px;
  padding: 0 10px;
  font-size: 12px;
}

.adm-btn-danger-ghost {
  background: #fff;
  color: #b91c1c;
  border: 1px solid #fecaca;
  height: 32px;
  padding: 0 12px;
  font-size: 12.5px;
}

.adm-btn-danger-ghost:hover {
  background: #fef2f2;
}

.adm-upload-btn {
  background: #eef5f1;
  color: #11402c;
  border: 1px solid #c1d6ca;
  height: 32px;
  padding: 0 12px;
  font-size: 12.5px;
}

.adm-upload-btn:hover {
  background: #dff0e7;
}

.adm-upload-primary {
  height: 34px;
}

.adm-inline-upload {
  display: flex;
  gap: 8px;
  align-items: center;
}

.adm-inline-upload input {
  flex: 1;
  min-width: 0;
}

/* Media Grid */
.adm-media-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}

.adm-media-item {
  border: 1px solid #e3eae6;
  border-radius: 5px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: #fafcfb;
}

.adm-media-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
}

.adm-media-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.adm-pdf-box {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid #d7e4dd;
  border-radius: 5px;
  background: #f4f9f6;
}

.adm-pdf-badge {
  flex-shrink: 0;
  padding: 4px 8px;
  border-radius: 4px;
  background: #11402c;
  color: #fff;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.08em;
}

.adm-pdf-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.adm-pdf-meta strong {
  font-size: 13.5px;
  color: #0d0f0e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.adm-pdf-meta span {
  font-size: 12px;
  color: #4f6359;
}

.adm-pdf-empty {
  padding: 12px 14px;
  border: 1px dashed #cfd9d4;
  border-radius: 5px;
  background: #fafcfb;
  font-size: 12.5px;
  color: #66786f;
}

.adm-status-toggle {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 12px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}

.adm-status-toggle:disabled {
  opacity: 0.6;
  cursor: wait;
}

.adm-status-toggle.is-online {
  background: #eaf6ef;
  color: #11402c;
  border: 1px solid #b8dcc7;
}

.adm-status-toggle.is-online:hover:not(:disabled) {
  background: #dcf0e4;
  border-color: #93caa9;
}

.adm-status-toggle.is-offline {
  background: #fff3eb;
  color: #a33a12;
  border: 1px solid #f0c2a8;
}

.adm-status-toggle.is-offline:hover:not(:disabled) {
  background: #ffe6d6;
  border-color: #e4a380;
}

.adm-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}

.adm-img-box {
  width: 100%;
  aspect-ratio: 3 / 2;
  background: #0d2b1e;
  border-radius: 4px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}

.adm-img-empty {
  padding: 0 12px;
  font-size: 12px;
  font-weight: 600;
  color: #55665d;
  text-align: center;
}

.adm-checker {
  background-image: linear-gradient(45deg, #dce3df 25%, transparent 25%),
    linear-gradient(-45deg, #dce3df 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #dce3df 75%),
    linear-gradient(-45deg, transparent 75%, #dce3df 75%);
  background-size: 16px 16px;
  background-position: 0 0, 0 8px, 8px -8px, -8px 0;
  background-color: #f3f6f4;
}

.adm-img-box img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

/* Badge Split + Live Preview */
.adm-badge-split {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 310px;
  gap: 20px;
  align-items: start;
}

.adm-preview-panel {
  background: #0e3826;
  border-radius: 6px;
  padding: 18px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  position: sticky;
  top: 0;
}

.adm-preview-label {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #bce2cf;
}

.adm-card-stage {
  background: #ffffff;
  border-radius: 10px;
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.32);
}

.adm-live-card {
  position: relative;
  width: 238px;
  min-height: 392px;
  padding: 20px 16px 16px;
  color: #141615;
  font-family: 'Inter Tight', sans-serif;
}

.adm-live-card h4 {
  margin: 0;
  font-size: 30px;
  line-height: 0.95;
  font-weight: 800;
  letter-spacing: -0.5px;
}

.adm-live-card .yr {
  position: absolute;
  right: 16px;
  top: 62px;
  font-size: 11px;
  font-weight: 700;
}

.adm-live-card .role {
  margin-top: 12px;
  padding-top: 5px;
  border-top: 1px solid #222;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.2px;
}

.adm-live-card .ph {
  width: 92px;
  height: 112px;
  margin: 12px auto;
  border-radius: 6px;
  background-color: #dfe4e1;
  background-repeat: no-repeat;
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.06);
}

.adm-live-card .row {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  font-size: 9px;
  font-weight: 700;
  padding: 6px 0 3px;
  border-bottom: 1.5px dotted #333;
}

.adm-live-card .row b {
  font-weight: 600;
}

/* Rows editor */
.adm-rows-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.adm-row-line {
  display: grid;
  grid-template-columns: 140px 1fr auto;
  gap: 8px;
  align-items: center;
}

.adm-icon-del {
  background: transparent;
  border: 1px solid #e2e8e5;
  color: #8b3333;
  height: 34px;
  padding: 0 10px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.adm-icon-del:hover {
  background: #fef2f2;
  border-color: #fecaca;
}

/* Video Preview */
.adm-video-frame {
  width: 100%;
  max-width: 720px;
  aspect-ratio: 16 / 9;
  background: #000;
  border-radius: 5px;
  overflow: hidden;
}

.adm-video-sm {
  max-width: 560px;
}

.adm-video-frame video {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

/* Cases Split */
.adm-cases-split {
  display: grid;
  grid-template-columns: 290px minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}

.adm-case-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.adm-case-row {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 10px 11px;
  border-radius: 5px;
  border: 1px solid #e5ece8;
  background: #fafcfb;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.adm-case-row:hover {
  background: #f0f6f3;
}

.adm-case-row.active {
  background: #e7f4ed;
  border-color: #1a5a40;
}

.adm-case-row.is-draft {
  border-style: dashed;
  border-color: #11402c;
  background: #eef8f2;
}

.adm-panel.is-creating {
  border-color: #1a5a40;
  box-shadow: 0 0 0 2px rgba(17, 64, 44, 0.12);
}

.adm-create-banner {
  padding: 10px 12px;
  border-radius: 4px;
  background: #edf7f1;
  border: 1px solid #c3dfd0;
  color: #11402c;
  font-size: 12.5px;
  line-height: 1.45;
  font-weight: 600;
}

.adm-case-footer {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 10px;
  padding-top: 8px;
  border-top: 1px solid #e7edea;
}

.adm-btn-sm {
  height: 32px;
  padding: 0 12px;
  font-size: 12.5px;
}

.adm-case-num {
  font-size: 12px;
  font-weight: 700;
  color: #1a5a40;
  font-variant-numeric: tabular-nums;
}

.adm-case-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.adm-case-info strong {
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.adm-case-info span {
  font-size: 11.5px;
  color: #5b6d64;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.adm-case-order {
  display: flex;
  gap: 4px;
}

.adm-ord-btn {
  width: 24px;
  height: 24px;
  border: 1px solid #cdd8d2;
  border-radius: 3px;
  background: #fff;
  color: #21322a;
  font-size: 12px;
  cursor: pointer;
}

.adm-ord-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.adm-confirm-inline {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  font-weight: 600;
  color: #b91c1c;
}

/* Repeatable Resume Items */
.adm-repeat-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.adm-repeat-item {
  border: 1px solid #e4ebe7;
  border-radius: 5px;
  padding: 14px;
  background: #fafcfb;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.adm-repeat-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
}

@media (max-width: 1024px) {
  .adm-workspace {
    grid-template-columns: 210px 1fr;
  }

  .adm-media-grid {
    grid-template-columns: 1fr;
  }

  .adm-badge-split,
  .adm-cases-split {
    grid-template-columns: 1fr;
  }

  .adm-form-4col {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 760px) {
  .adm-workspace {
    grid-template-columns: 1fr;
    grid-template-rows: auto 1fr;
  }

  .adm-sidebar {
    max-height: 220px;
  }

  .adm-topbar {
    padding: 0 14px;
  }

  .adm-content {
    padding: 18px 14px 48px;
  }

  .adm-form-2col,
  .adm-form-3col,
  .adm-form-4col {
    grid-template-columns: 1fr;
  }
}
</style>
