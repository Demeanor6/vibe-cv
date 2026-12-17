<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import {
  fetchSiteContent,
  fetchSiteOnlineStatus,
  prefetchSiteContent,
  readCachedSiteContent,
  siteOfflineMessageRef,
  siteOfflineRef,
} from '@/api/cms';
import {
  ensureDisplayMediaUrl,
  getDisplayMediaUrl,
  getMediaLoadProgress,
  isCloudMediaUrl,
  peekDisplayMediaUrl,
  preloadPayloadMedia,
} from '@/api/media';
import AdminPanel from '@/components/AdminPanel.vue';
import LanyardBadge from '@/components/LanyardBadge.vue';
import ResumeDrawer from '@/components/ResumeDrawer.vue';
import { DEFAULT_CASES, DEFAULT_CONFIG } from '@/data/cases';
import type { PortfolioCase, SiteConfig, SiteContentPayload } from '@/types/cms';

type Mode = 'hero' | 'case';

interface Pose {
  s: number;
  x: number;
  y: number;
}

const EASE_OUT = 'cubic-bezier(.2,.8,.2,1)';
const EASE_IN = 'cubic-bezier(.5,0,.75,0)';
const EASE_GLIDE = 'cubic-bezier(.65,0,.35,1)';

// Start cloud prefetch immediately before component mount
const cachedCloudBoot = readCachedSiteContent();
const initialCloudPrefetch = cachedCloudBoot
  ? fetchSiteContent({ forceRefresh: true, strict: true })
  : prefetchSiteContent();
void fetchSiteOnlineStatus();
if (cachedCloudBoot) {
  preloadPayloadMedia(cachedCloudBoot);
  if (typeof document !== 'undefined' && cachedCloudBoot.config.site_title) {
    document.title = cachedCloudBoot.config.site_title;
  }
}

// Dynamic CMS state (hydrated from local cache immediately if available, else waits for cloud before paint)
const siteConfig = ref<SiteConfig>(
  cachedCloudBoot
    ? cachedCloudBoot.config
    : JSON.parse(JSON.stringify(DEFAULT_CONFIG))
);
const cases = ref<PortfolioCase[]>(
  cachedCloudBoot
    ? cachedCloudBoot.cases
    : JSON.parse(JSON.stringify(DEFAULT_CASES))
);
const hasResolvedData = ref(Boolean(cachedCloudBoot));
const hasLoadedCloudData = ref(false);
const contentReady = ref(false);

const mode = ref<Mode>('hero');
const isCasePose = ref(false);
const isMobile = ref(false);
const isGliding = ref(false);
const currentIndex = ref(0);

// Overlays
const resumeOpen = ref(false);
const adminOpen = ref(false);
const siteOffline = siteOfflineRef;
const siteOfflineMessage = siteOfflineMessageRef;

const pre = reactive({
  tags: [true, true, true, true],
  wm: true,
  script: true,
  badge: true,
  hint: true,
});

// Template refs
const stageRef = ref<HTMLElement | null>(null);
const frameRef = ref<HTMLElement | null>(null);
const plateRef = ref<HTMLImageElement | null>(null);
const cutRef = ref<HTMLImageElement | null>(null);
const casePlateRef = ref<HTMLImageElement | null>(null);
const transRef = ref<HTMLVideoElement | null>(null);
const screenRef = ref<HTMLElement | null>(null);
const flashRef = ref<HTMLElement | null>(null);
const deskWmRef = ref<SVGSVGElement | null>(null);
const deskScriptRef = ref<HTMLElement | null>(null);
const deskBadgeRef = ref<InstanceType<typeof LanyardBadge> | null>(null);

const mobWmRef = ref<SVGSVGElement | null>(null);
const mobScriptRef = ref<HTMLElement | null>(null);
const mobBadgeBoxRef = ref<HTMLElement | null>(null);
const mobBadgeRef = ref<InstanceType<typeof LanyardBadge> | null>(null);

const tag1Ref = ref<HTMLElement | null>(null);
const tag2Ref = ref<HTMLElement | null>(null);
const tag3Ref = ref<HTMLElement | null>(null);
const hintRef = ref<HTMLElement | null>(null);

const ticketRef = ref<HTMLElement | null>(null);
const descRef = ref<HTMLElement | null>(null);
const caseVideoRefs = ref<(HTMLVideoElement | null)[]>([]);
const caseVideoReady = reactive<Record<number, boolean>>({});

const activeCase = computed<PortfolioCase>(() => {
  if (!cases.value.length) return DEFAULT_CASES[0];
  return cases.value[currentIndex.value] || cases.value[0];
});

const activeCaseVideoReady = computed(() => Boolean(caseVideoReady[activeCase.value.id]));
const activeCaseLoadPct = computed(() => getMediaLoadProgress(activeCase.value.video_url));

const caseCounter = computed(() => {
  const total = Math.max(1, cases.value.length);
  const cur = Math.min(currentIndex.value + 1, total);
  return `${String(cur).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
});

const heroPlateSrc = computed(() => getDisplayMediaUrl(siteConfig.value.hero_plate_url));
const casePlateSrc = computed(() => getDisplayMediaUrl(siteConfig.value.case_plate_url));

// Only overlay the foreground cutout if it is explicitly set and not the stale default
// cutout paired with a user-replaced hero background plate.
const heroCutoutSrc = computed(() => {
  const rawCutout = siteConfig.value.hero_cutout_url?.trim() || '';
  if (!rawCutout) return '';
  const rawPlate = siteConfig.value.hero_plate_url?.trim() || '';
  const isCustomPlate = Boolean(rawPlate) && rawPlate !== DEFAULT_CONFIG.hero_plate_url;
  const isDefaultCutout = rawCutout === DEFAULT_CONFIG.hero_cutout_url;
  if (isCustomPlate && isDefaultCutout) {
    return '';
  }
  return getDisplayMediaUrl(rawCutout);
});

// Runtime state
let busy = false;
let transReady = false;
let transBlobUrl: string | null = null;
let loadedTransSrc = '';
let lastWheel = 0;
let touchStartX = 0;
let touchStartY = 0;
let transRaf = 0;
let swayAnims: Animation[] = [];
let heroOutAnims: Animation[] = [];
let failsafeTimer: number | null = null;

const rmQuery =
  typeof window !== 'undefined'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
const isReducedMotion = () => Boolean(rmQuery?.matches);
const dur = (ms: number) => (isReducedMotion() ? 0 : ms);

function wait(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function setBusy(v: boolean) {
  busy = v;
  document.body.classList.toggle('busy', v);
}

function setCaseBodyClass(v: boolean) {
  document.body.classList.toggle('is-case', v);
}

function getBadgeEls(): HTMLElement[] {
  const list: HTMLElement[] = [];
  if (deskBadgeRef.value?.el) list.push(deskBadgeRef.value.el);
  if (mobBadgeRef.value?.el) list.push(mobBadgeRef.value.el);
  return list;
}

function getWmEls(): Element[] {
  const list: Element[] = [];
  if (deskWmRef.value) list.push(deskWmRef.value);
  if (mobWmRef.value) list.push(mobWmRef.value);
  return list;
}

function getScriptEls(): HTMLElement[] {
  const list: HTMLElement[] = [];
  if (deskScriptRef.value) list.push(deskScriptRef.value);
  if (mobScriptRef.value) list.push(mobScriptRef.value);
  return list;
}

function getTagEls(): HTMLElement[] {
  return [tag1Ref.value, tag2Ref.value, tag3Ref.value].filter(
    (el): el is HTMLElement => Boolean(el)
  );
}

function getDescChildren(): HTMLElement[] {
  if (!descRef.value) return [];
  return Array.from(descRef.value.children) as HTMLElement[];
}

function onCaseVideoLoadStart(caseId: number, idx: number) {
  const vid = caseVideoRefs.value[idx];
  if (!vid || vid.readyState < 2) {
    caseVideoReady[caseId] = false;
  }
}

function onCaseVideoReady(caseId: number, idx: number) {
  caseVideoReady[caseId] = true;
  const vid = caseVideoRefs.value[idx];
  if (vid && mode.value === 'case' && idx === currentIndex.value && !adminOpen.value && vid.src) {
    vid.style.opacity = '1';
    if (vid.paused) {
      const p = vid.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
  }
}

function setCaseVideoRef(el: unknown, index: number) {
  const vid = (el as HTMLVideoElement | null) ?? null;
  caseVideoRefs.value[index] = vid;
  const item = cases.value[index];
  if (vid && item && vid.readyState >= 2) {
    caseVideoReady[item.id] = true;
  }
  if (vid && mode.value === 'case') {
    const isCurrent = index === currentIndex.value;
    vid.style.opacity = isCurrent ? '1' : '0';
    if (isCurrent && !adminOpen.value && vid.src) {
      const p = vid.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
  }
}

function isOverlayActive(): boolean {
  return resumeOpen.value || adminOpen.value || siteOffline.value;
}

async function applyContentPayload(payload: SiteContentPayload) {
  if (payload.config) {
    siteConfig.value = payload.config;
    if (payload.config.site_title) {
      document.title = payload.config.site_title;
    }
  }
  if (Array.isArray(payload.cases) && payload.cases.length > 0) {
    cases.value = payload.cases;
    caseVideoRefs.value.length = payload.cases.length;
    if (currentIndex.value >= payload.cases.length) {
      currentIndex.value = 0;
    }
  }
  hasResolvedData.value = true;
  await nextTick();
  place(mode.value);

  if (mode.value === 'case' && !adminOpen.value) {
    caseVideoRefs.value.forEach((v, idx) => {
      if (!v) return;
      v.style.opacity = idx === currentIndex.value ? '1' : '0';
    });
    playOnly(currentIndex.value);
  }
}

watch(
  () => siteConfig.value.transition_video_url,
  (url) => {
    if (hasResolvedData.value && url && url !== loadedTransSrc) {
      loadTransitionBlob(url);
    }
  }
);

async function ensureHeroVisualsReady(cfg: SiteConfig): Promise<void> {
  const urls = new Set<string>();
  const rawPlate = cfg.hero_plate_url?.trim() || '';
  const rawCutout = cfg.hero_cutout_url?.trim() || '';
  const isCustomPlate = Boolean(rawPlate) && rawPlate !== DEFAULT_CONFIG.hero_plate_url;
  const isDefaultCutout = rawCutout === DEFAULT_CONFIG.hero_cutout_url;

  [
    rawPlate,
    !(isCustomPlate && isDefaultCutout) ? rawCutout : '',
    cfg.badge_image_url?.trim() || '',
    cfg.badge_photo_url?.trim() || '',
  ].forEach((u) => {
    if (u && isCloudMediaUrl(u)) {
      urls.add(u);
    }
  });

  if (!urls.size) return;
  await Promise.all(Array.from(urls, (u) => ensureDisplayMediaUrl(u).catch(() => '')));
}

function computePose(targetMode: Mode): Pose {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const mobile = W <= 820;

  if (!mobile) {
    const cover = Math.max(W / 1440, H / 810);
    const u = Math.min(W / 1440, H / 900);

    if (targetMode === 'hero') {
      const s = cover;
      return { s, x: (W - 1440 * s) / 2, y: 0 };
    }

    const top = 66 * u;
    const fit = (H - top - 28 * u) / (762 - 79);
    let s: number;
    let y: number;
    if (fit >= cover) {
      s = cover;
      y = Math.min(0, Math.max(H - 810 * s, top - 79 * s));
    } else {
      s = fit;
      y = top - 79 * fit;
    }
    return { s, x: (W - 1440 * s) / 2, y };
  }

  if (targetMode === 'hero') {
    const s = Math.min(W / 650, (0.62 * H) / 810);
    return { s, x: W / 2 - 805 * s, y: H - 790 * s };
  }

  const navH = 0.022 * H + 42 + 22;
  const ticketH = ticketRef.value?.offsetHeight || 160;
  const descH = descRef.value?.offsetHeight || 60;
  const uiBottom = 62 + ticketH + 18 + Math.max(60, descH) + 14;
  const s = Math.min((W - 28) / 905, Math.max(0.2, (H - navH - uiBottom) / (762 - 95)));
  return { s, x: W / 2 - 720 * s, y: H - navH - 762 * s };
}

function fitHero(p: Pose) {
  const W = window.innerWidth;
  const H = window.innerHeight;
  if (W <= 820) return;

  const wmEl = deskWmRef.value;
  const badgeEl = deskBadgeRef.value?.el;
  const scriptEl = deskScriptRef.value;
  if (!wmEl || !badgeEl || !scriptEl) return;

  const vl = Math.max(0, -p.x / p.s);
  const vr = Math.min(1440, (W - p.x) / p.s);
  const pad = 18 / p.s;

  wmEl.style.left = `${vl + 0.6 * pad}px`;
  wmEl.style.width = `${vr - vl - 1.2 * pad}px`;

  badgeEl.style.left = `${Math.min(986, vr - pad - 417)}px`;
  const vb = Math.min(810, (H - p.y) / p.s);
  badgeEl.style.top = `${Math.min(-165, vb - 56 / p.s - 935)}px`;

  scriptEl.style.left = `${vl + pad + 70}px`;
}

function place(targetMode: Mode) {
  const W = window.innerWidth;
  isMobile.value = W <= 820;

  if (isMobile.value) {
    const mbWidth = mobBadgeBoxRef.value?.offsetWidth || Math.min(W * 0.78, 340);
    const th = ticketRef.value?.offsetHeight || 160;
    document.documentElement.style.setProperty('--mbs', String(mbWidth / 582));
    document.documentElement.style.setProperty('--th', `${th}px`);
  }

  const p = computePose(targetMode);
  if (frameRef.value) {
    frameRef.value.style.transform = `translate(${p.x}px, ${p.y}px) scale(${p.s})`;
  }
  isCasePose.value = targetMode === 'case';

  if (targetMode === 'hero' && !isMobile.value) {
    fitHero(p);
  }
}

function stopSway() {
  swayAnims.forEach((a) => a.cancel());
  swayAnims = [];
}

function startSway() {
  stopSway();
  if (isReducedMotion()) return;
  for (const el of getBadgeEls()) {
    const anim = el.animate(
      [{ transform: 'rotate(-1.1deg)' }, { transform: 'rotate(1.1deg)' }],
      {
        duration: 3200,
        iterations: Infinity,
        direction: 'alternate',
        easing: 'ease-in-out',
      }
    );
    swayAnims.push(anim);
  }
}

function onBadgeSwing() {
  if (mode.value !== 'hero' || busy || isReducedMotion() || isOverlayActive()) return;
  for (const el of getBadgeEls()) {
    el.animate(
      [
        { transform: 'rotate(0deg)' },
        { transform: 'rotate(-6deg)' },
        { transform: 'rotate(4deg)' },
        { transform: 'rotate(-2deg)' },
        { transform: 'rotate(0deg)' },
      ],
      {
        duration: 1400,
        easing: 'ease-out',
        composite: 'add',
      }
    );
  }
}

function revealPreImmediately() {
  pre.tags = [false, false, false, false];
  pre.wm = false;
  pre.script = false;
  pre.badge = false;
  pre.hint = false;
  const all = [
    ...getTagEls(),
    ...getWmEls(),
    ...getScriptEls(),
    ...getBadgeEls(),
    ...(hintRef.value ? [hintRef.value] : []),
  ];
  all.forEach((el) => el.classList.remove('pre'));
}

function runEntrance() {
  if (document.documentElement.dataset.in === '1') return;
  document.documentElement.dataset.in = '1';

  place('hero');

  if (isReducedMotion()) {
    revealPreImmediately();
    return;
  }

  getTagEls().forEach((el, i) => {
    const anim = el.animate(
      [
        { opacity: 0, transform: 'translateY(-40px) rotate(-4deg)' },
        { opacity: 1, transform: 'none' },
      ],
      {
        duration: 700,
        delay: 120 + i * 80,
        easing: 'cubic-bezier(.3,1.5,.5,1)',
        fill: 'both',
      }
    );
    anim.onfinish = () => {
      el.classList.remove('pre');
      pre.tags[i] = false;
      anim.cancel();
    };
  });

  getWmEls().forEach((el) => {
    const anim = el.animate(
      [
        { opacity: 0, transform: 'translateY(60px)', clipPath: 'inset(100% 0 0 0)' },
        { opacity: 1, transform: 'none', clipPath: 'inset(0 0 0 0)' },
      ],
      {
        duration: 1100,
        delay: 260,
        easing: EASE_OUT,
        fill: 'both',
      }
    );
    anim.onfinish = () => {
      el.classList.remove('pre');
      pre.wm = false;
      anim.cancel();
    };
  });

  getScriptEls().forEach((el) => {
    const anim = el.animate(
      [
        { opacity: 0, clipPath: 'inset(0 100% 0 0)' },
        { opacity: 1, clipPath: 'inset(0 0 0 0)' },
      ],
      {
        duration: 900,
        delay: 1050,
        easing: 'cubic-bezier(.5,0,.3,1)',
        fill: 'both',
      }
    );
    anim.onfinish = () => {
      el.classList.remove('pre');
      pre.script = false;
      anim.cancel();
    };
  });

  const badges = getBadgeEls();
  let badgesFinished = 0;
  badges.forEach((el) => {
    const anim = el.animate(
      [
        { opacity: 0, transform: 'translateY(-120%) rotate(8deg)', offset: 0 },
        { opacity: 1, transform: 'translateY(0) rotate(-3deg)', offset: 0.6 },
        { opacity: 1, transform: 'translateY(0) rotate(1.6deg)', offset: 0.8 },
        { opacity: 1, transform: 'translateY(0) rotate(0deg)', offset: 1 },
      ],
      {
        duration: 1500,
        delay: 700,
        easing: EASE_OUT,
        fill: 'both',
      }
    );
    anim.onfinish = () => {
      el.classList.remove('pre');
      pre.badge = false;
      anim.cancel();
      badgesFinished += 1;
      if (badgesFinished === badges.length && mode.value === 'hero' && !busy) {
        startSway();
      }
    };
  });

  if (hintRef.value) {
    const hintEl = hintRef.value;
    const anim = hintEl.animate([{ opacity: 0 }, { opacity: 0.85 }], {
      duration: 600,
      delay: 1800,
      easing: EASE_OUT,
      fill: 'both',
    });
    anim.onfinish = () => {
      hintEl.classList.remove('pre');
      pre.hint = false;
      anim.cancel();
    };
  }
}

function clearHeroOutAnims() {
  heroOutAnims.forEach((a) => a.cancel());
  heroOutAnims = [];
}

function heroOut() {
  clearHeroOutAnims();
  stopSway();
  const d = dur(380);

  for (const el of getWmEls()) {
    heroOutAnims.push(
      el.animate(
        [
          { opacity: 1, transform: 'none' },
          { opacity: 0, transform: 'translateY(-40px)' },
        ],
        { duration: d, easing: EASE_IN, fill: 'forwards' }
      )
    );
  }

  for (const el of getScriptEls()) {
    heroOutAnims.push(
      el.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: d,
        easing: EASE_IN,
        fill: 'forwards',
      })
    );
  }

  for (const el of getBadgeEls()) {
    heroOutAnims.push(
      el.animate(
        [
          { opacity: 1, transform: 'rotate(0deg)' },
          { opacity: 0, transform: 'translateY(-110%) rotate(-6deg)' },
        ],
        { duration: d, easing: EASE_IN, fill: 'forwards' }
      )
    );
  }
}

function heroIn() {
  clearHeroOutAnims();
  revealPreImmediately();

  if (isReducedMotion()) return;

  for (const el of getWmEls()) {
    const anim = el.animate(
      [
        { opacity: 0, transform: 'translateY(40px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 700, easing: EASE_OUT, fill: 'both' }
    );
    anim.onfinish = () => anim.cancel();
  }

  for (const el of getScriptEls()) {
    const anim = el.animate(
      [
        { opacity: 0, clipPath: 'inset(0 100% 0 0)' },
        { opacity: 1, clipPath: 'inset(0 0 0 0)' },
      ],
      { duration: 700, delay: 250, easing: EASE_OUT, fill: 'both' }
    );
    anim.onfinish = () => anim.cancel();
  }

  const badges = getBadgeEls();
  let done = 0;
  for (const el of badges) {
    const anim = el.animate(
      [
        { opacity: 0, transform: 'translateY(-110%) rotate(6deg)', offset: 0 },
        { opacity: 1, transform: 'translateY(0) rotate(-2deg)', offset: 0.7 },
        { opacity: 1, transform: 'translateY(0) rotate(0deg)', offset: 1 },
      ],
      { duration: 1100, easing: EASE_OUT, fill: 'both' }
    );
    anim.onfinish = () => {
      anim.cancel();
      done += 1;
      if (done === badges.length && mode.value === 'hero') {
        startSway();
      }
    };
  }
}

function preloadCase(idx: number) {
  const item = cases.value[idx];
  if (item?.video_url && isCloudMediaUrl(item.video_url)) {
    void ensureDisplayMediaUrl(item.video_url);
  }
  const vid = caseVideoRefs.value[idx];
  if (!vid) return;
  if (vid.preload !== 'auto') {
    vid.preload = 'auto';
  }
  if (vid.src && vid.readyState === 0) {
    vid.load();
  }
}

function playOnly(idx: number) {
  preloadCase(idx);
  caseVideoRefs.value.forEach((vid, i) => {
    if (!vid) return;
    if (i === idx) {
      if (vid.src) {
        try {
          vid.currentTime = 0;
        } catch {
          // Ignore seek errors while metadata is still loading
        }
        const p = vid.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    } else {
      vid.pause();
    }
  });
}

function pauseAllCaseVideos() {
  caseVideoRefs.value.forEach((vid) => vid?.pause());
}

function flashScreen(peak: number, ms: number) {
  if (!flashRef.value || isReducedMotion()) return;
  flashRef.value.getAnimations().forEach((a) => a.cancel());
  flashRef.value.animate(
    [{ opacity: 0 }, { opacity: peak, offset: 0.25 }, { opacity: 0 }],
    { duration: ms, easing: 'ease-out' }
  );
}

async function caseIn(idx: number, first: boolean) {
  currentIndex.value = idx;
  await nextTick();

  if (isMobile.value) {
    const th = ticketRef.value?.offsetHeight || 160;
    document.documentElement.style.setProperty('--th', `${th}px`);
    place('case');
  }

  const ticketEl = ticketRef.value;
  const descKids = getDescChildren();

  if (isReducedMotion()) {
    if (ticketEl) {
      ticketEl.getAnimations().forEach((a) => a.cancel());
      ticketEl.style.opacity = '1';
      ticketEl.style.transform = 'none';
    }
    descKids.forEach((el) => {
      el.getAnimations().forEach((a) => a.cancel());
      el.style.opacity = '1';
      el.style.transform = 'none';
    });
    return;
  }

  if (ticketEl) {
    ticketEl.getAnimations().forEach((a) => a.cancel());
    ticketEl.animate(
      [
        { opacity: 0, transform: 'translateY(-60px) rotate(-6deg)', offset: 0 },
        { opacity: 1, transform: 'translateY(6px) rotate(1.2deg)', offset: 0.7 },
        { opacity: 1, transform: 'none', offset: 1 },
      ],
      {
        duration: 800,
        delay: first ? 150 : 0,
        easing: EASE_OUT,
        fill: 'both',
      }
    );
  }

  descKids.forEach((el, k) => {
    el.getAnimations().forEach((a) => a.cancel());
    el.animate(
      [
        { opacity: 0, transform: 'translateY(14px)' },
        { opacity: 1, transform: 'none' },
      ],
      {
        duration: 600,
        delay: (first ? 250 : 80) + k * 70,
        easing: EASE_OUT,
        fill: 'both',
      }
    );
  });
}

function caseOut(): Promise<void> {
  const ticketEl = ticketRef.value;
  const descKids = getDescChildren();

  if (isReducedMotion()) {
    if (ticketEl) {
      ticketEl.getAnimations().forEach((a) => a.cancel());
      ticketEl.style.opacity = '0';
    }
    descKids.forEach((el) => {
      el.getAnimations().forEach((a) => a.cancel());
      el.style.opacity = '0';
    });
    return Promise.resolve();
  }

  const anims: Promise<unknown>[] = [];

  if (ticketEl) {
    ticketEl.getAnimations().forEach((a) => a.cancel());
    const a = ticketEl.animate(
      [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'translateY(-40px) rotate(4deg)' },
      ],
      { duration: 380, easing: EASE_IN, fill: 'forwards' }
    );
    anims.push(a.finished.catch(() => {}));
  }

  descKids.forEach((el, k) => {
    el.getAnimations().forEach((a) => a.cancel());
    const a = el.animate(
      [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'translateY(-10px)' },
      ],
      { duration: 300, delay: k * 40, easing: EASE_IN, fill: 'forwards' }
    );
    anims.push(a.finished.catch(() => {}));
  });

  return Promise.all(anims).then(() => {});
}

function playTransitionClip(rate: number): Promise<{ stalled: boolean }> {
  return new Promise((resolve) => {
    const trans = transRef.value;
    if (!trans) {
      resolve({ stalled: true });
      return;
    }

    trans.muted = true;
    trans.defaultMuted = true;
    trans.playsInline = true;

    let finished = false;
    const finish = (stalled: boolean) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(safety);
      cancelAnimationFrame(transRaf);
      trans.removeEventListener('ended', onEnded);
      trans.removeEventListener('error', onError);
      trans.pause();
      resolve({ stalled });
    };

    const onEnded = () => finish(false);
    const onError = () => finish(true);

    trans.addEventListener('ended', onEnded, { once: true });
    trans.addEventListener('error', onError, { once: true });

    const dInit = trans.duration;
    const expectedMs =
      dInit && Number.isFinite(dInit) && dInit > 0 ? Math.ceil((dInit / rate) * 1000) : 2800;
    const safety = window.setTimeout(() => finish(false), Math.max(3800, expectedMs + 1200));

    // Set a single constant playbackRate strictly below 2.0x so WebKit/Safari, Firefox,
    // and mobile hardware decoders stay in full-frame decoding mode instead of freezing
    // on I-frames (the built-in MP4 has sparse keyframes).
    trans.defaultPlaybackRate = rate;
    trans.playbackRate = rate;

    const startedAt = performance.now();
    const startPos = trans.currentTime;

    const tick = () => {
      if (finished) return;
      const d = trans.duration;
      const cur = trans.currentTime;
      const p = d && Number.isFinite(d) && d > 0 ? cur / d : 0;
      if (trans.ended || (d && Number.isFinite(d) && d > 0 && (p >= 0.992 || cur >= d - 0.04))) {
        finish(false);
        return;
      }

      // If playback fails to advance (e.g., iOS Low Power Mode or strict autoplay block),
      // exit promptly into a smooth crossfade instead of freezing on a single frame.
      if (performance.now() - startedAt > 750 && cur - startPos < 0.03) {
        finish(true);
        return;
      }

      transRaf = requestAnimationFrame(tick);
    };

    const playPromise = trans.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => finish(true));
    }
    transRaf = requestAnimationFrame(tick);
  });
}

async function arriveCase(targetIdx = 0) {
  const safeIdx = Math.max(0, Math.min(targetIdx, Math.max(0, cases.value.length - 1)));
  mode.value = 'case';
  setCaseBodyClass(true);

  if (plateRef.value) plateRef.value.style.visibility = 'hidden';
  if (cutRef.value) {
    cutRef.value.getAnimations().forEach((a) => a.cancel());
    cutRef.value.style.opacity = '0';
  }
  if (screenRef.value) {
    screenRef.value.getAnimations().forEach((a) => a.cancel());
    screenRef.value.style.opacity = '1';
  }

  flashScreen(0.55, 600);

  caseVideoRefs.value.forEach((v, idx) => {
    if (!v) return;
    v.getAnimations().forEach((a) => a.cancel());
    v.style.opacity = idx === safeIdx ? '1' : '0';
  });

  const activeVid = caseVideoRefs.value[safeIdx];
  if (activeVid && !isReducedMotion()) {
    const a = activeVid.animate(
      [
        { opacity: 0, transform: 'scale(1.06)' },
        { opacity: 1, transform: 'scale(1)' },
      ],
      { duration: 700, easing: EASE_OUT, fill: 'both' }
    );
    a.onfinish = () => {
      activeVid.style.opacity = '1';
      a.cancel();
    };
  }

  playOnly(safeIdx);
  await caseIn(safeIdx, true);
  if (cases.value.length > 1) {
    preloadCase((safeIdx + 1) % cases.value.length);
  }

  await wait(dur(700));
  isGliding.value = false;
  setBusy(false);
}

async function toCase(targetIdx = 0) {
  if (busy || mode.value === 'case') return;
  setBusy(true);

  const safeIdx = Math.max(0, Math.min(targetIdx, Math.max(0, cases.value.length - 1)));
  currentIndex.value = safeIdx;
  // Give the target showcase video a 1.5-2.5s head start while the transition clip plays
  preloadCase(safeIdx);
  await nextTick();

  heroOut();
  await wait(dur(330));

  const trans = transRef.value;
  const plate = plateRef.value;
  const cut = cutRef.value;
  const casePlate = casePlateRef.value;

  const canPlayTrans = Boolean(trans && (transReady || trans.readyState >= 2) && trans.src);

  if (isReducedMotion() || !canPlayTrans || !trans) {
    isGliding.value = false;
    place('case');
    if (casePlate) {
      casePlate.getAnimations().forEach((a) => a.cancel());
      if (isReducedMotion()) {
        casePlate.style.opacity = '1';
      } else {
        const a = casePlate.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: 500,
          easing: EASE_OUT,
          fill: 'forwards',
        });
        await a.finished.catch(() => {});
        casePlate.style.opacity = '1';
        a.cancel();
      }
    }
    if (plate) plate.style.visibility = 'hidden';
    if (cut) cut.style.opacity = '0';
    await arriveCase(safeIdx);
    return;
  }

  if (trans.currentTime > 0.05) {
    try {
      trans.currentTime = 0;
    } catch {
      // Ignore seek errors on browsers still buffering
    }
  }
  trans.style.opacity = '1';

  await nextFrame();
  await nextFrame();

  if (plate) plate.style.visibility = 'hidden';

  if (cut) {
    cut.getAnimations().forEach((a) => a.cancel());
    const cutFade = cut.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 260,
      easing: 'ease-out',
      fill: 'forwards',
    });
    cutFade.onfinish = () => {
      cut.style.opacity = '0';
      cutFade.cancel();
    };
  }

  const transRate = 1.85;
  const clipDur = trans.duration;
  const glideSec =
    clipDur && Number.isFinite(clipDur) && clipDur > 0
      ? Math.min(2.8, Math.max(1.2, clipDur / transRate))
      : 2.2;

  document.documentElement.style.setProperty('--glide', `${glideSec.toFixed(2)}s`);
  isGliding.value = true;
  await nextTick();
  place('case');

  const { stalled } = await playTransitionClip(transRate);

  if (casePlate) {
    casePlate.getAnimations().forEach((a) => a.cancel());
    casePlate.style.filter = 'none';
    if (stalled && !isReducedMotion()) {
      const fadeIn = casePlate.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 420,
        easing: EASE_OUT,
        fill: 'forwards',
      });
      await fadeIn.finished.catch(() => {});
      casePlate.style.opacity = '1';
      fadeIn.cancel();
    } else {
      casePlate.style.opacity = '1';
    }
  }
  trans.style.opacity = '0';

  await arriveCase(safeIdx);
}

async function swapTo(nextIdx: number) {
  if (busy || mode.value !== 'case' || !cases.value.length) return;
  if (nextIdx === currentIndex.value) return;
  setBusy(true);
  preloadCase(nextIdx);

  const prevIdx = currentIndex.value;
  const oldVid = caseVideoRefs.value[prevIdx];
  const newVid = caseVideoRefs.value[nextIdx];

  const oldFadePromise =
    oldVid && !isReducedMotion()
      ? oldVid
          .animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: 350,
            easing: 'ease-out',
            fill: 'forwards',
          })
          .finished.catch(() => {})
      : Promise.resolve();

  await Promise.all([caseOut(), oldFadePromise]);

  if (oldVid) {
    oldVid.pause();
    oldVid.getAnimations().forEach((a) => a.cancel());
    oldVid.style.opacity = '0';
  }

  flashScreen(0.35, 420);

  if (newVid) {
    newVid.getAnimations().forEach((a) => a.cancel());
    newVid.style.opacity = '1';
    if (!isReducedMotion()) {
      const a = newVid.animate(
        [
          { opacity: 0, transform: 'scale(1.04)' },
          { opacity: 1, transform: 'scale(1)' },
        ],
        { duration: 500, easing: EASE_OUT, fill: 'both' }
      );
      a.onfinish = () => {
        newVid.style.opacity = '1';
        a.cancel();
      };
    }
  }

  playOnly(nextIdx);
  await caseIn(nextIdx, false);
  if (cases.value.length > 1) {
    preloadCase((nextIdx + 1) % cases.value.length);
  }

  await wait(dur(520));
  setBusy(false);
}

async function toHero() {
  if (busy || mode.value === 'hero') return;
  setBusy(true);

  const screenEl = screenRef.value;
  const screenFade =
    screenEl && !isReducedMotion()
      ? screenEl
          .animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: 300,
            easing: 'ease-out',
            fill: 'forwards',
          })
          .finished.catch(() => {})
      : Promise.resolve();

  pauseAllCaseVideos();
  const outPromise = caseOut();

  mode.value = 'hero';
  setCaseBodyClass(false);

  document.documentElement.style.setProperty('--glide', '0.9s');
  isGliding.value = !isReducedMotion();
  await nextTick();
  place('hero');

  const plate = plateRef.value;
  const cut = cutRef.value;
  const casePlate = casePlateRef.value;

  if (plate) plate.style.visibility = 'visible';

  if (cut) {
    cut.getAnimations().forEach((a) => a.cancel());
    if (isReducedMotion()) {
      cut.style.opacity = '1';
    } else {
      const cutIn = cut.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 700,
        delay: 150,
        easing: EASE_OUT,
        fill: 'both',
      });
      cutIn.onfinish = () => {
        cut.style.opacity = '1';
        cutIn.cancel();
      };
    }
  }

  if (casePlate) {
    casePlate.getAnimations().forEach((a) => a.cancel());
    if (isReducedMotion()) {
      casePlate.style.opacity = '0';
      casePlate.style.filter = 'none';
    } else {
      const cpOut = casePlate.animate(
        [
          { opacity: 1, filter: 'blur(0px)' },
          { opacity: 0, filter: 'blur(12px)' },
        ],
        { duration: 800, easing: EASE_GLIDE, fill: 'forwards' }
      );
      cpOut.onfinish = () => {
        casePlate.style.opacity = '0';
        casePlate.style.filter = 'none';
        cpOut.cancel();
      };
    }
  }

  if (plate && !isReducedMotion()) {
    plate.getAnimations().forEach((a) => a.cancel());
    const plZoom = plate.animate(
      [
        { transform: 'scale(1.12)', filter: 'blur(8px)' },
        { transform: 'scale(1)', filter: 'blur(0px)' },
      ],
      { duration: 900, easing: EASE_OUT, fill: 'both' }
    );
    plZoom.onfinish = () => plZoom.cancel();
  }

  screenFade.then(() => {
    if (screenEl) {
      screenEl.getAnimations().forEach((a) => a.cancel());
      screenEl.style.opacity = '0';
    }
    caseVideoRefs.value.forEach((v) => {
      if (!v) return;
      v.getAnimations().forEach((a) => a.cancel());
      v.style.opacity = '0';
    });
  });

  await wait(dur(250));
  heroIn();

  await Promise.all([outPromise, wait(dur(750))]);
  if (transRef.value && transReady) {
    transRef.value.currentTime = 0;
  }
  isGliding.value = false;
  setBusy(false);
}

// Navigation & Overlay Actions
function onPortfolioClick() {
  resumeOpen.value = false;
  adminOpen.value = false;
  if (mode.value === 'hero') toCase(0);
}

function onStudioClick() {
  resumeOpen.value = false;
  adminOpen.value = false;
  if (mode.value === 'case') toHero();
}

function onOpenResume() {
  adminOpen.value = false;
  resumeOpen.value = true;
}

function onCloseAdmin() {
  adminOpen.value = false;
  if (window.location.hash === '#admin' || window.location.pathname === '/admin') {
    window.history.replaceState(null, '', '/');
  }
  place(mode.value);
}

function onJumpToCaseFromResume(idx: number) {
  resumeOpen.value = false;
  if (mode.value === 'hero') {
    toCase(idx);
  } else {
    swapTo(idx);
  }
}

function onNextCase() {
  if (mode.value !== 'case' || !cases.value.length) return;
  if (cases.value.length === 1) return;
  swapTo((currentIndex.value + 1) % cases.value.length);
}

function onPrevCase() {
  if (mode.value !== 'case') return;
  if (currentIndex.value === 0) {
    toHero();
  } else {
    swapTo(currentIndex.value - 1);
  }
}

function onWheel(e: WheelEvent) {
  if (isOverlayActive()) return;
  e.preventDefault();
  if (busy) return;
  if (Math.abs(e.deltaY) < 18) return;
  const now = Date.now();
  if (now - lastWheel < 900) return;
  lastWheel = now;

  if (mode.value === 'hero') {
    if (e.deltaY > 0) toCase(0);
  } else {
    if (e.deltaY > 0) onNextCase();
    else onPrevCase();
  }
}

function onTouchStart(e: TouchEvent) {
  if (isOverlayActive()) return;
  if (e.touches.length !== 1) return;
  touchStartX = e.touches[0].clientX;
  touchStartY = e.touches[0].clientY;
}

function onTouchMove(e: TouchEvent) {
  if (isOverlayActive()) return;
  e.preventDefault();
}

function onTouchEnd(e: TouchEvent) {
  if (isOverlayActive()) return;
  if (busy || e.changedTouches.length !== 1) return;
  const dx = e.changedTouches[0].clientX - touchStartX;
  const dy = e.changedTouches[0].clientY - touchStartY;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);

  if (Math.max(absX, absY) < 40) return;

  if (mode.value === 'hero') {
    if (dy <= -40 && absY >= absX) {
      toCase(0);
    }
  } else {
    if (absX > absY) {
      if (dx <= -40) onNextCase();
      else if (dx >= 40) onPrevCase();
    } else {
      if (dy <= -40) onNextCase();
      else if (dy >= 40) onPrevCase();
    }
  }
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape' && resumeOpen.value) {
    resumeOpen.value = false;
    return;
  }

  if (isOverlayActive() || busy) return;
  const k = e.key;
  const isNextKey = k === 'ArrowDown' || k === 'PageDown' || k === ' ';
  const isRightKey = k === 'ArrowRight';
  const isPrevKey = k === 'ArrowUp' || k === 'PageUp' || k === 'ArrowLeft';

  if (mode.value === 'hero') {
    if (isNextKey) {
      e.preventDefault();
      toCase(0);
    }
  } else {
    if (isNextKey || isRightKey) {
      e.preventDefault();
      onNextCase();
    } else if (isPrevKey) {
      e.preventDefault();
      onPrevCase();
    }
  }
}

function onResize() {
  isGliding.value = false;
  place(mode.value);
}

function onHashChange() {
  if (window.location.hash === '#admin' || window.location.pathname === '/admin') {
    adminOpen.value = true;
    resumeOpen.value = false;
  }
}

async function loadTransitionBlob(srcUrl: string) {
  const trans = transRef.value;
  if (!trans || !srcUrl) return;

  loadedTransSrc = srcUrl;
  transReady = false;

  if (transBlobUrl) {
    URL.revokeObjectURL(transBlobUrl);
    transBlobUrl = null;
  }

  trans.muted = true;
  trans.defaultMuted = true;
  trans.playsInline = true;

  const markReady = () => {
    if (loadedTransSrc === srcUrl) {
      transReady = true;
    }
  };
  trans.addEventListener('loadeddata', markReady, { once: true });
  trans.addEventListener('canplay', markReady, { once: true });

  try {
    const playableUrl = await ensureDisplayMediaUrl(srcUrl);
    if (loadedTransSrc !== srcUrl || !playableUrl) return;

    // Stream direct URLs (/media/... or https://...) natively so Safari/WebKit and Firefox
    // can use byte-range decoding cleanly instead of stalling on in-memory Blob URLs.
    // Cloud media assets (cloud-media://) already resolve to a cached Blob URL with explicit MIME.
    trans.src = playableUrl;
    trans.load();
    if (trans.readyState >= 2) {
      transReady = true;
    }
  } catch {
    if (loadedTransSrc !== srcUrl) return;
    const fallbackUrl = getDisplayMediaUrl(srcUrl);
    if (fallbackUrl) {
      trans.src = fallbackUrl;
      trans.load();
    }
  }
}

function onNetworkOnline() {
  if (hasLoadedCloudData.value) return;
  void fetchSiteContent({ forceRefresh: true, strict: true })
    .then((payload) => {
      hasLoadedCloudData.value = true;
      return applyContentPayload(payload);
    })
    .catch(() => {
      // Still offline or unreachable; keep current displayed content untouched
    });
}

onMounted(async () => {
  if (window.location.pathname === '/admin' || window.location.hash === '#admin') {
    adminOpen.value = true;
  }

  place('hero');

  window.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('touchstart', onTouchStart, { passive: true });
  window.addEventListener('touchmove', onTouchMove, { passive: false });
  window.addEventListener('touchend', onTouchEnd, { passive: true });
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', onResize);
  window.addEventListener('hashchange', onHashChange);
  window.addEventListener('online', onNetworkOnline);

  failsafeTimer = window.setTimeout(() => {
    hasResolvedData.value = true;
    contentReady.value = true;
    void nextTick(() => {
      place('hero');
      requestAnimationFrame(() => runEntrance());
    });
  }, 5500);

  if (cachedCloudBoot) {
    // Repeat visit: cached cloud data is already active — resolve IndexedDB blobs (~15ms) and reveal immediately
    await Promise.race([ensureHeroVisualsReady(siteConfig.value), wait(450)]);
    contentReady.value = true;
    await nextTick();
    place('hero');
    loadTransitionBlob(siteConfig.value.transition_video_url);
    preloadCase(0);

    // Refresh silently from cloud in background; strict mode ensures network errors NEVER overwrite with defaults
    void initialCloudPrefetch
      .then((payload) => {
        hasLoadedCloudData.value = true;
        return applyContentPayload(payload);
      })
      .catch(() => {
        // Keep cached cloud content untouched when network is temporarily unavailable
      });
  } else {
    // Brand-new visit: wait cleanly for Firestore + hero image before revealing so default data never flashes
    const contentSync = initialCloudPrefetch
      .catch(() => fetchSiteContent())
      .then((payload) => {
        if (readCachedSiteContent()) {
          hasLoadedCloudData.value = true;
        }
        return applyContentPayload(payload);
      })
      .catch(() => {
        hasResolvedData.value = true;
      });

    await Promise.race([contentSync, wait(4000)]);
    hasResolvedData.value = true;
    await Promise.race([ensureHeroVisualsReady(siteConfig.value), wait(2200)]);
    contentReady.value = true;
    await nextTick();
    place('hero');
    loadTransitionBlob(siteConfig.value.transition_video_url);
    preloadCase(0);
  }

  const plateReady = new Promise<void>((resolve) => {
    const img = plateRef.value;
    if (!img || !img.src || img.complete) {
      resolve();
      return;
    }
    img.addEventListener('load', () => resolve(), { once: true });
    img.addEventListener('error', () => resolve(), { once: true });
  });

  const fontsReady = document.fonts ? document.fonts.ready.then(() => {}) : Promise.resolve();

  Promise.race([Promise.all([fontsReady, plateReady]), wait(1400)]).then(() => {
    requestAnimationFrame(() => runEntrance());
  });
});

onBeforeUnmount(() => {
  if (failsafeTimer !== null) window.clearTimeout(failsafeTimer);
  cancelAnimationFrame(transRaf);
  stopSway();
  clearHeroOutAnims();
  if (transBlobUrl) URL.revokeObjectURL(transBlobUrl);

  window.removeEventListener('wheel', onWheel);
  window.removeEventListener('touchstart', onTouchStart);
  window.removeEventListener('touchmove', onTouchMove);
  window.removeEventListener('touchend', onTouchEnd);
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('resize', onResize);
  window.removeEventListener('hashchange', onHashChange);
  window.removeEventListener('online', onNetworkOnline);
  document.body.classList.remove('is-case', 'busy');
});
</script>

<template>
  <div ref="stageRef" class="stage" :class="{ 'm-case': isCasePose }">
    <!-- Offline / Maintenance Curtain (shown to public visitors when admin takes the site offline) -->
    <div v-if="siteOffline && !adminOpen" class="offline-curtain" role="status" aria-live="polite">
      <div class="offline-card">
        <div class="offline-pill">
          <span class="offline-dot" aria-hidden="true" />
          <span>OFFLINE // MAINTENANCE</span>
        </div>
        <h1 class="offline-wordmark">{{ siteConfig.wordmark || 'PORTFOLIO' }}</h1>
        <p class="offline-desc">
          {{ siteOfflineMessage || '网站正在更新维护中，暂未对外开放。' }}
        </p>
      </div>
    </div>

    <!-- Minimal ambient boot curtain shown only on first uncached cloud fetch -->
    <div v-if="!contentReady && !adminOpen && !siteOffline" class="boot-curtain" aria-hidden="true">
      <div class="boot-line"><span class="boot-pulse" /></div>
    </div>

    <!-- 1440 x 810 Scene Frame -->
    <div
      ref="frameRef"
      class="frame stage-boot-layer"
      :class="[
        isMobile ? 'm-fade' : 'd-fade',
        { 'm-case': isCasePose, glide: isGliding, 'boot-hidden': !contentReady },
      ]"
    >
      <img
        v-if="hasResolvedData && heroPlateSrc"
        ref="plateRef"
        class="plate"
        :src="heroPlateSrc"
        alt="Portfolio hero studio portrait"
        draggable="false"
      />

      <svg
        ref="deskWmRef"
        class="wm"
        :class="{ pre: pre.wm }"
        viewBox="0 0 1440 260"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="wmGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#ffffff" stop-opacity="1" />
            <stop offset="0.5" stop-color="#f1f5f3" stop-opacity="0.9" />
            <stop offset="1" stop-color="#d7e6de" stop-opacity="0.28" />
          </linearGradient>
        </defs>
        <text
          x="14"
          y="214"
          textLength="1412"
          lengthAdjust="spacingAndGlyphs"
          fill="url(#wmGrad)"
        >
          {{ siteConfig.wordmark }}
        </text>
      </svg>

      <img
        v-if="hasResolvedData && heroCutoutSrc"
        ref="cutRef"
        class="cut"
        :src="heroCutoutSrc"
        alt=""
        aria-hidden="true"
        draggable="false"
      />

      <LanyardBadge
        v-if="hasResolvedData"
        ref="deskBadgeRef"
        :config="siteConfig"
        :class="{ pre: pre.badge }"
        @swing="onBadgeSwing"
      />

      <div ref="deskScriptRef" class="script" :class="{ pre: pre.script }" aria-hidden="true">
        {{ siteConfig.handwriting }}
      </div>

      <video
        ref="transRef"
        class="trans"
        muted
        playsinline
        webkit-playsinline="true"
        disablepictureinpicture
        preload="auto"
      />

      <img
        v-if="hasResolvedData && casePlateSrc"
        ref="casePlateRef"
        class="caseplate"
        :src="casePlateSrc"
        alt="Silver laptop centered facing camera"
        draggable="false"
      />

      <div ref="screenRef" class="screen">
        <video
          v-for="(item, idx) in cases"
          :key="item.id"
          :ref="(el) => setCaseVideoRef(el, idx)"
          :src="hasResolvedData ? peekDisplayMediaUrl(item.video_url) : ''"
          muted
          loop
          playsinline
          webkit-playsinline="true"
          disablepictureinpicture
          :preload="idx === currentIndex || idx === 0 ? 'auto' : 'metadata'"
          @loadstart="onCaseVideoLoadStart(item.id, idx)"
          @loadeddata="onCaseVideoReady(item.id, idx)"
          @canplay="onCaseVideoReady(item.id, idx)"
          @playing="onCaseVideoReady(item.id, idx)"
        />
        <div
          class="screen-loader"
          :class="{ 'is-hidden': mode !== 'case' || activeCaseVideoReady }"
          aria-hidden="true"
        >
          <div class="screen-loader-inner">
            <div class="screen-loader-bar">
              <span
                class="screen-loader-fill"
                :class="{ 'is-indeterminate': activeCaseLoadPct <= 0 }"
                :style="activeCaseLoadPct > 0 ? { width: `${activeCaseLoadPct}%` } : undefined"
              />
            </div>
            <div class="screen-loader-label">
              {{ activeCaseLoadPct > 0 ? `LOADING PREVIEW ${activeCaseLoadPct}%` : 'LOADING PREVIEW' }}
            </div>
          </div>
        </div>
        <div ref="flashRef" class="flash" />
      </div>

      <button
        type="button"
        class="screen-hit"
        aria-label="Next portfolio case"
        @click="onNextCase"
      />
    </div>

    <!-- Viewport-pinned UI layer (z 20) -->
    <div class="ui stage-boot-layer" :class="{ 'boot-hidden': !contentReady }">
      <nav class="nav-bar" aria-label="主导航">
        <div class="nav-group">
          <button
            ref="tag1Ref"
            type="button"
            class="tag t1"
            :class="{ pre: pre.tags[0], 'is-active': mode === 'hero' && !resumeOpen }"
            @click="onStudioClick"
          >
            {{ siteConfig.nav_studio }}
          </button>
          <button
            ref="tag2Ref"
            type="button"
            class="tag t2"
            :class="{ pre: pre.tags[1], 'is-active': mode === 'case' && !resumeOpen }"
            @click="onPortfolioClick"
          >
            {{ siteConfig.nav_portfolio }}
          </button>
        </div>
        <button
          ref="tag3Ref"
          type="button"
          class="tag t3"
          :class="{ pre: pre.tags[2], 'is-active': resumeOpen }"
          @click="onOpenResume"
        >
          {{ siteConfig.nav_resume }}
        </button>
      </nav>

      <button
        type="button"
        class="logo"
        aria-label="Return to studio hero"
        @click="onStudioClick"
      >
        {{ siteConfig.wordmark }}
      </button>

      <svg
        ref="mobWmRef"
        class="m-wm m-only"
        :class="{ pre: pre.wm }"
        viewBox="0 0 1440 240"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="mWmGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#ffffff" stop-opacity="1" />
            <stop offset="0.5" stop-color="#f1f5f3" stop-opacity="0.9" />
            <stop offset="1" stop-color="#d7e6de" stop-opacity="0.3" />
          </linearGradient>
        </defs>
        <text
          x="10"
          y="210"
          textLength="1420"
          lengthAdjust="spacingAndGlyphs"
          fill="url(#mWmGrad)"
        >
          {{ siteConfig.wordmark }}
        </text>
      </svg>

      <div
        ref="mobScriptRef"
        class="m-script m-only"
        :class="{ pre: pre.script }"
        aria-hidden="true"
      >
        {{ siteConfig.handwriting }}
      </div>

      <div ref="mobBadgeBoxRef" class="m-badge m-only">
        <LanyardBadge
          v-if="hasResolvedData"
          ref="mobBadgeRef"
          :config="siteConfig"
          :class="{ pre: pre.badge }"
          @swing="onBadgeSwing"
        />
      </div>

      <aside ref="ticketRef" class="ticket" aria-label="Case details">
        <span class="hole h-tl" aria-hidden="true" />
        <span class="hole h-tr" aria-hidden="true" />
        <span class="hole h-bl" aria-hidden="true" />
        <span class="hole h-br" aria-hidden="true" />
        <h2>{{ activeCase.title }}</h2>
        <div class="rows">
          <div v-for="(row, rIdx) in activeCase.rows" :key="rIdx" class="t-row">
            {{ row }}
          </div>
        </div>
      </aside>

      <div ref="descRef" class="desc">
        <div class="k">{{ activeCase.desc_key }}</div>
        <p>{{ activeCase.description }}</p>
        <div class="num">{{ caseCounter }}</div>
      </div>

      <button
        type="button"
        class="nav-case prev"
        :class="{ dim: currentIndex === 0 }"
        @click="onPrevCase"
      >
        <span class="c" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M19 12H5M11 6l-6 6 6 6" />
          </svg>
        </span>
        <span class="lbl">previous <br />case</span>
      </button>

      <button type="button" class="nav-case next" @click="onNextCase">
        <span class="c" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </span>
        <span class="lbl">next <br />case</span>
      </button>

      <div ref="hintRef" class="hint" :class="{ pre: pre.hint }" aria-hidden="true">
        <span class="line"><span class="bead" /></span>
        <span>{{ siteConfig.scroll_hint }}</span>
      </div>
    </div>

    <ResumeDrawer
      :open="resumeOpen"
      :config="siteConfig"
      :cases="cases"
      @close="resumeOpen = false"
      @open-case="onJumpToCaseFromResume"
    />

    <AdminPanel
      :open="adminOpen"
      :config="siteConfig"
      :cases="cases"
      @close="onCloseAdmin"
      @updated="applyContentPayload"
    />
  </div>
</template>
