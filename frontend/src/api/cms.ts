import { ref } from 'vue';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromCache,
  getDocFromServer,
  getDocsFromCache,
  getDocsFromServer,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { DEFAULT_CASES, DEFAULT_CONFIG } from '@/data/cases';
import {
  OperationType,
  getAdminAuth,
  getAdminDb,
  handleFirestoreError,
  isAuthorizedAdmin,
  isOfflineFirestoreError,
  publicDb,
  signInAdminWithGoogle,
  signOutAdminGoogle,
  waitForAuthReady,
} from '@/firebase';
import {
  deleteResumePdf,
  preloadPayloadMedia,
  uploadCloudMedia,
  uploadResumePdf,
  type ResumePdfMeta,
} from '@/api/media';
import type {
  BadgeRow,
  PortfolioCase,
  ResumeAward,
  ResumeEducation,
  ResumeExperience,
  ResumeProfile,
  ResumeSkillGroup,
  SiteConfig,
  SiteContentPayload,
} from '@/types/cms';

const SITE_CONFIG_COLLECTION = 'site_config';
const SITE_CONFIG_DOC_ID = 'main';
const CASES_COLLECTION = 'portfolio_cases';
const MEDIA_COLLECTION = 'media_assets';
const SITE_OFFLINE_DOC_ID = 'site_offline_marker';
const TOKEN_STORAGE_KEY = 'hrw_cv_admin_token';
const CONTENT_CACHE_KEY = 'hrw_cv_cloud_cache_v1';
const SITE_STATUS_CACHE_KEY = 'hrw_cv_site_status_v1';
const DEFAULT_OFFLINE_MESSAGE = '网站正在更新维护中，暂未对外开放。';

function readCachedSiteStatus(): { offline: boolean; message: string } {
  if (typeof window === 'undefined') return { offline: false, message: '' };
  try {
    const raw = window.localStorage.getItem(SITE_STATUS_CACHE_KEY);
    if (!raw) return { offline: false, message: '' };
    const parsed = JSON.parse(raw) as { offline?: unknown; message?: unknown };
    return {
      offline: Boolean(parsed?.offline),
      message: typeof parsed?.message === 'string' ? parsed.message : '',
    };
  } catch {
    return { offline: false, message: '' };
  }
}

function writeCachedSiteStatus(offline: boolean, message: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SITE_STATUS_CACHE_KEY, JSON.stringify({ offline, message }));
  } catch {
    // Ignore storage errors
  }
}

const initialSiteStatus = readCachedSiteStatus();
export const siteOfflineRef = ref<boolean>(initialSiteStatus.offline);
export const siteOfflineMessageRef = ref<string>(initialSiteStatus.message);

let bootFetchPromise: Promise<SiteContentPayload> | null = null;

export function readCachedSiteContent(): SiteContentPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CONTENT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SiteContentPayload>;
    if (!parsed || !parsed.config || !Array.isArray(parsed.cases) || !parsed.cases.length) {
      return null;
    }
    return {
      config: docToSiteConfig(parsed.config as unknown as Record<string, unknown>),
      cases: parsed.cases.map((c) => docToPortfolioCase(c as unknown as Record<string, unknown>)),
    };
  } catch {
    return null;
  }
}

export function writeCachedSiteContent(payload: SiteContentPayload): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CONTENT_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function clampStr(value: unknown, maxLen: number, fallback = ''): string {
  const str = typeof value === 'string' ? value : value == null ? fallback : String(value);
  return str.length > maxLen ? str.slice(0, maxLen) : str;
}

function sanitizeBadgeRows(rows: unknown): BadgeRow[] {
  if (!Array.isArray(rows)) return DEFAULT_CONFIG.badge_rows;
  return rows.slice(0, 10).map((item) => {
    const row = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    return {
      label: clampStr(row.label, 60),
      value: clampStr(row.value, 120),
    };
  });
}

function sanitizeResume(raw: unknown): ResumeProfile {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const def = DEFAULT_CONFIG.resume;

  const experience: ResumeExperience[] = Array.isArray(src.experience)
    ? src.experience.slice(0, 20).map((item) => {
        const e = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        return {
          period: clampStr(e.period, 80),
          role: clampStr(e.role, 120),
          company: clampStr(e.company, 120),
          location: clampStr(e.location, 100),
          highlights: Array.isArray(e.highlights)
            ? e.highlights.slice(0, 12).map((h) => clampStr(h, 400))
            : [],
        };
      })
    : def.experience;

  const education: ResumeEducation[] = Array.isArray(src.education)
    ? src.education.slice(0, 10).map((item) => {
        const ed = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        return {
          period: clampStr(ed.period, 80),
          degree: clampStr(ed.degree, 160),
          school: clampStr(ed.school, 160),
          detail: clampStr(ed.detail, 300),
        };
      })
    : def.education;

  const skills: ResumeSkillGroup[] = Array.isArray(src.skills)
    ? src.skills.slice(0, 15).map((item) => {
        const sk = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        return {
          category: clampStr(sk.category, 80),
          items: Array.isArray(sk.items)
            ? sk.items.slice(0, 20).map((s) => clampStr(s, 60))
            : [],
        };
      })
    : def.skills;

  const awards: ResumeAward[] = Array.isArray(src.awards)
    ? src.awards.slice(0, 20).map((item) => {
        const aw = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        return {
          year: clampStr(aw.year, 20),
          title: clampStr(aw.title, 160),
          issuer: clampStr(aw.issuer, 120),
        };
      })
    : def.awards;

  const wechatVal =
    typeof src.wechat === 'string'
      ? src.wechat
      : typeof src.telegram === 'string'
        ? src.telegram
        : def.wechat;

  return {
    name: clampStr(src.name, 120, def.name),
    role: clampStr(src.role, 160, def.role),
    location: clampStr(src.location, 120, def.location),
    availability: clampStr(src.availability, 200, def.availability),
    summary: clampStr(src.summary, 2000, def.summary),
    email: clampStr(src.email, 160, def.email),
    wechat: clampStr(wechatVal, 120, def.wechat),
    website: clampStr(src.website, 256, def.website),
    experience,
    education,
    skills,
    awards,
  };
}

function buildSanitizedConfigDoc(input: Partial<SiteConfig>, base: SiteConfig = DEFAULT_CONFIG) {
  const merged = { ...base, ...input };
  return {
    site_title: clampStr(merged.site_title, 200, DEFAULT_CONFIG.site_title),
    wordmark: clampStr(merged.wordmark, 80, DEFAULT_CONFIG.wordmark),
    handwriting: clampStr(merged.handwriting, 120, DEFAULT_CONFIG.handwriting),
    scroll_hint: clampStr(merged.scroll_hint, 120, DEFAULT_CONFIG.scroll_hint),
    nav_studio: clampStr(merged.nav_studio, 60, DEFAULT_CONFIG.nav_studio),
    nav_portfolio: clampStr(merged.nav_portfolio, 60, DEFAULT_CONFIG.nav_portfolio),
    nav_resume: clampStr(merged.nav_resume, 60, DEFAULT_CONFIG.nav_resume),
    nav_admin: clampStr(merged.nav_admin, 60, DEFAULT_CONFIG.nav_admin),
    hero_plate_url: clampStr(merged.hero_plate_url, 2048, DEFAULT_CONFIG.hero_plate_url),
    hero_cutout_url: clampStr(merged.hero_cutout_url, 2048, DEFAULT_CONFIG.hero_cutout_url),
    badge_image_url: clampStr(merged.badge_image_url, 2048, DEFAULT_CONFIG.badge_image_url),
    badge_photo_url: clampStr(merged.badge_photo_url, 2048, ''),
    case_plate_url: clampStr(merged.case_plate_url, 2048, DEFAULT_CONFIG.case_plate_url),
    transition_video_url: clampStr(
      merged.transition_video_url,
      2048,
      DEFAULT_CONFIG.transition_video_url
    ),
    badge_title_line1: clampStr(merged.badge_title_line1, 60, DEFAULT_CONFIG.badge_title_line1),
    badge_title_line2: clampStr(merged.badge_title_line2, 60, DEFAULT_CONFIG.badge_title_line2),
    badge_year: clampStr(merged.badge_year, 20, DEFAULT_CONFIG.badge_year),
    badge_role: clampStr(merged.badge_role, 120, DEFAULT_CONFIG.badge_role),
    badge_rows: sanitizeBadgeRows(merged.badge_rows),
    resume: sanitizeResume(merged.resume),
  };
}

function docToSiteConfig(raw: Record<string, unknown>): SiteConfig {
  const sanitized = buildSanitizedConfigDoc(raw as Partial<SiteConfig>, DEFAULT_CONFIG);
  let updatedAtStr: string | null = null;
  const ts = raw.updatedAt as Timestamp | string | undefined;
  if (ts && typeof ts === 'object' && 'toDate' in ts && typeof ts.toDate === 'function') {
    updatedAtStr = ts.toDate().toISOString();
  } else if (typeof ts === 'string') {
    updatedAtStr = ts;
  }
  return {
    ...sanitized,
    updated_at: updatedAtStr,
  };
}

function docToPortfolioCase(raw: Record<string, unknown>): PortfolioCase {
  const client = clampStr(raw.client, 120);
  const category = clampStr(raw.category, 120);
  const year = clampStr(raw.year, 20, '2026');
  return {
    id: Math.max(1, Math.trunc(Number(raw.id) || 1)),
    order: Math.max(0, Math.min(10000, Math.trunc(Number(raw.order) || 0))),
    title: clampStr(raw.title, 120, 'UNTITLED'),
    client,
    category,
    year,
    rows: [client, category, year],
    desc_key: clampStr(raw.desc_key, 120),
    description: clampStr(raw.description, 600),
    video_url: clampStr(raw.video_url, 2048, '/media/vell-lookbook.mp4'),
    external_link: clampStr(raw.external_link, 2048, ''),
  };
}

function buildSanitizedCaseDoc(item: {
  id: number;
  order: number;
  title: string;
  client: string;
  category: string;
  year: string;
  desc_key: string;
  description: string;
  video_url: string;
  external_link: string;
}) {
  const title = clampStr(item.title.trim(), 120);
  if (!title) {
    throw new Error('作品标题不能为空');
  }
  return {
    id: Math.max(1, Math.trunc(item.id)),
    order: Math.max(0, Math.min(10000, Math.trunc(item.order))),
    title,
    client: clampStr(item.client.trim(), 120),
    category: clampStr(item.category.trim(), 120),
    year: clampStr(item.year.trim() || '2026', 20),
    desc_key: clampStr(item.desc_key.trim() || `// ${title.toLowerCase()}`, 120),
    description: clampStr(item.description.trim(), 600),
    video_url: clampStr(item.video_url.trim() || '/media/vell-lookbook.mp4', 2048),
    external_link: clampStr((item.external_link || '').trim(), 2048),
    isPublished: true,
    updatedAt: serverTimestamp(),
  };
}

function caseDocId(id: number): string {
  return `case_${Math.max(1, Math.trunc(id))}`;
}

async function readFirestoreContent(): Promise<{
  hasConfig: boolean;
  hasCases: boolean;
  config: SiteConfig;
  cases: PortfolioCase[];
}> {
  const configPath = `${SITE_CONFIG_COLLECTION}/${SITE_CONFIG_DOC_ID}`;
  const cfgRef = doc(publicDb, SITE_CONFIG_COLLECTION, SITE_CONFIG_DOC_ID);
  const casesQuery = query(
    collection(publicDb, CASES_COLLECTION),
    where('isPublished', '==', true)
  );

  const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  // Fetch config and portfolio cases in parallel to cut cold-start latency in half.
  // When offline or server is unreachable, fall back immediately to Firestore's persistent cache
  // instead of issuing a second failing network request.
  const [cfgResult, casesResult] = await Promise.all([
    (isBrowserOffline
      ? getDocFromCache(cfgRef)
      : getDocFromServer(cfgRef).catch(() => getDocFromCache(cfgRef)))
      .then((snap) => ({ ok: true as const, snap }))
      .catch((error) => ({ ok: false as const, error })),
    (isBrowserOffline
      ? getDocsFromCache(casesQuery)
      : getDocsFromServer(casesQuery).catch(() => getDocsFromCache(casesQuery)))
      .then((snap) => ({ ok: true as const, snap }))
      .catch((error) => ({ ok: false as const, error })),
  ]);

  let hasConfig = false;
  let config: SiteConfig = DEFAULT_CONFIG;
  if (cfgResult.ok) {
    if (cfgResult.snap.exists()) {
      hasConfig = true;
      config = docToSiteConfig(cfgResult.snap.data() as Record<string, unknown>);
    }
  } else if (isOfflineFirestoreError(cfgResult.error)) {
    throw cfgResult.error;
  } else {
    handleFirestoreError(cfgResult.error, OperationType.GET, configPath);
  }

  let hasCases = false;
  let cases: PortfolioCase[] = [];
  if (casesResult.ok) {
    if (!casesResult.snap.empty) {
      hasCases = true;
      cases = casesResult.snap.docs
        .map((d) => docToPortfolioCase(d.data() as Record<string, unknown>))
        .sort((a, b) => a.order - b.order || a.id - b.id);
    }
  } else if (isOfflineFirestoreError(casesResult.error)) {
    throw casesResult.error;
  } else {
    handleFirestoreError(casesResult.error, OperationType.LIST, CASES_COLLECTION);
  }

  return {
    hasConfig,
    hasCases,
    config,
    cases: hasCases ? cases : DEFAULT_CASES,
  };
}

async function ensureCloudSeeded(): Promise<void> {
  const current = await readFirestoreContent();
  if (current.hasConfig && current.hasCases) return;

  // If cloud is still empty, pull any existing local server data first before seeding
  let seedConfig = DEFAULT_CONFIG;
  let seedCases = DEFAULT_CASES;
  try {
    const res = await fetch('/api/content/');
    if (res.ok) {
      const local = (await res.json()) as SiteContentPayload;
      if (local?.config) seedConfig = local.config;
      if (Array.isArray(local?.cases) && local.cases.length) seedCases = local.cases;
    }
  } catch {
    // Use built-in defaults
  }

  const adminDb = getAdminDb();
  const batch = writeBatch(adminDb);
  if (!current.hasConfig) {
    const sanitizedCfg = buildSanitizedConfigDoc(seedConfig, DEFAULT_CONFIG);
    batch.set(doc(adminDb, SITE_CONFIG_COLLECTION, SITE_CONFIG_DOC_ID), {
      ...sanitizedCfg,
      updatedAt: serverTimestamp(),
    });
  }
  if (!current.hasCases) {
    seedCases.forEach((c, idx) => {
      const payload = buildSanitizedCaseDoc({
        id: c.id || idx + 1,
        order: c.order || idx + 1,
        title: c.title,
        client: c.client,
        category: c.category,
        year: c.year,
        desc_key: c.desc_key,
        description: c.description,
        video_url: c.video_url,
        external_link: c.external_link || '',
      });
      batch.set(doc(adminDb, CASES_COLLECTION, caseDocId(payload.id)), payload);
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${SITE_CONFIG_COLLECTION}/${SITE_CONFIG_DOC_ID}`);
  }
}

async function assertAdminAuth(): Promise<void> {
  const user = getAdminAuth().currentUser ?? (await waitForAuthReady());
  const allowed = await isAuthorizedAdmin(user);
  if (!allowed) {
    const err = new Error('未授权访问，请先使用管理员 Google 账号登录后台。') as Error & {
      status?: number;
    };
    err.status = 401;
    throw err;
  }
}

export function getStoredToken(): string {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredToken(token: string): void {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

async function fetchSiteContentInternal(options?: {
  strict?: boolean;
}): Promise<SiteContentPayload> {
  let cloudError: unknown = null;
  try {
    const cloud = await readFirestoreContent();
    if (cloud.hasConfig || cloud.hasCases) {
      const payload = { config: cloud.config, cases: cloud.cases };
      writeCachedSiteContent(payload);
      preloadPayloadMedia(payload);
      return payload;
    }
  } catch (err) {
    cloudError = err;
    // Fall back to local cache / local API / defaults if Firestore is temporarily unreachable
  }

  if (options?.strict) {
    throw cloudError instanceof Error
      ? cloudError
      : new Error('云端内容暂时无法获取，已保留当前页面内容。');
  }

  // Always prefer last known good cloud data cached in localStorage over stale local defaults
  const cached = readCachedSiteContent();
  if (cached) {
    preloadPayloadMedia(cached);
    return cached;
  }

  try {
    const res = await fetch('/api/content/');
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      const payload = (await res.json()) as SiteContentPayload;
      if (payload?.config && Array.isArray(payload.cases) && payload.cases.length > 0) {
        preloadPayloadMedia(payload);
        return payload;
      }
    }
  } catch {
    // Fall back to built-in defaults
  }

  return { config: DEFAULT_CONFIG, cases: DEFAULT_CASES };
}

export function prefetchSiteContent(): Promise<SiteContentPayload> {
  if (!bootFetchPromise) {
    bootFetchPromise = fetchSiteContentInternal().finally(() => {
      // Clear once settled so subsequent admin refreshes always fetch fresh server state
      window.setTimeout(() => {
        bootFetchPromise = null;
      }, 300);
    });
  }
  return bootFetchPromise;
}

export async function fetchSiteContent(options?: {
  forceRefresh?: boolean;
  strict?: boolean;
}): Promise<SiteContentPayload> {
  if (!options?.forceRefresh && !options?.strict && bootFetchPromise) {
    return bootFetchPromise;
  }
  return fetchSiteContentInternal({ strict: options?.strict });
}

export async function loginAdminWithGoogle(): Promise<{
  user: { username: string; email: string; is_superuser: boolean };
}> {
  const user = await signInAdminWithGoogle();
  // Seed Firestore automatically on first admin login if database is empty
  await ensureCloudSeeded();
  return {
    user: {
      username: user.displayName || user.email || 'admin',
      email: user.email || '',
      is_superuser: true,
    },
  };
}

export async function logoutAdmin(): Promise<void> {
  setStoredToken('');
  await signOutAdminGoogle();
}

export async function verifyAdmin(): Promise<{
  authenticated: boolean;
  user: { username: string; email: string; is_superuser: boolean };
}> {
  const user = getAdminAuth().currentUser ?? (await waitForAuthReady());
  const allowed = await isAuthorizedAdmin(user);
  if (!allowed || !user) {
    return {
      authenticated: false,
      user: { username: '', email: '', is_superuser: false },
    };
  }
  return {
    authenticated: true,
    user: {
      username: user.displayName || user.email || 'admin',
      email: user.email || '',
      is_superuser: true,
    },
  };
}

export async function saveSiteConfig(patch: Partial<SiteConfig>): Promise<SiteContentPayload> {
  await assertAdminAuth();
  await ensureCloudSeeded();

  const current = await readFirestoreContent();
  const sanitized = buildSanitizedConfigDoc(patch, current.config);
  const targetPath = `${SITE_CONFIG_COLLECTION}/${SITE_CONFIG_DOC_ID}`;

  try {
    await setDoc(doc(getAdminDb(), SITE_CONFIG_COLLECTION, SITE_CONFIG_DOC_ID), {
      ...sanitized,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, targetPath);
  }

  const fresh = await readFirestoreContent();
  const payload = { config: fresh.config, cases: fresh.cases };
  writeCachedSiteContent(payload);
  return payload;
}

export async function createPortfolioCase(
  payload: Omit<PortfolioCase, 'id' | 'rows' | 'order'> & { order?: number }
): Promise<SiteContentPayload & { case: PortfolioCase }> {
  await assertAdminAuth();
  await ensureCloudSeeded();

  const current = await readFirestoreContent();
  const maxId = current.cases.reduce((m, c) => Math.max(m, c.id), 0);
  const maxOrder = current.cases.reduce((m, c) => Math.max(m, c.order), 0);
  const newId = maxId + 1;
  const newOrder = payload.order ?? maxOrder + 1;

  const docData = buildSanitizedCaseDoc({
    id: newId,
    order: newOrder,
    title: payload.title,
    client: payload.client,
    category: payload.category,
    year: payload.year,
    desc_key: payload.desc_key,
    description: payload.description,
    video_url: payload.video_url,
    external_link: payload.external_link || '',
  });
  const docId = caseDocId(newId);

  try {
    await setDoc(doc(getAdminDb(), CASES_COLLECTION, docId), docData);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${CASES_COLLECTION}/${docId}`);
  }

  const fresh = await readFirestoreContent();
  writeCachedSiteContent({ config: fresh.config, cases: fresh.cases });
  const created = fresh.cases.find((c) => c.id === newId) || docToPortfolioCase(docData);
  return { config: fresh.config, cases: fresh.cases, case: created };
}

export async function updatePortfolioCase(
  id: number,
  payload: Partial<Omit<PortfolioCase, 'id' | 'rows'>>
): Promise<SiteContentPayload & { case: PortfolioCase }> {
  await assertAdminAuth();
  await ensureCloudSeeded();

  const current = await readFirestoreContent();
  const existing = current.cases.find((c) => c.id === id);
  if (!existing) {
    throw new Error('作品不存在');
  }

  const docData = buildSanitizedCaseDoc({
    id: existing.id,
    order: payload.order ?? existing.order,
    title: payload.title ?? existing.title,
    client: payload.client ?? existing.client,
    category: payload.category ?? existing.category,
    year: payload.year ?? existing.year,
    desc_key: payload.desc_key ?? existing.desc_key,
    description: payload.description ?? existing.description,
    video_url: payload.video_url ?? existing.video_url,
    external_link: payload.external_link ?? existing.external_link,
  });
  const docId = caseDocId(id);

  try {
    await updateDoc(doc(getAdminDb(), CASES_COLLECTION, docId), {
      order: docData.order,
      title: docData.title,
      client: docData.client,
      category: docData.category,
      year: docData.year,
      desc_key: docData.desc_key,
      description: docData.description,
      video_url: docData.video_url,
      external_link: docData.external_link,
      isPublished: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${CASES_COLLECTION}/${docId}`);
  }

  const fresh = await readFirestoreContent();
  writeCachedSiteContent({ config: fresh.config, cases: fresh.cases });
  const updated = fresh.cases.find((c) => c.id === id) || docToPortfolioCase(docData);
  return { config: fresh.config, cases: fresh.cases, case: updated };
}

export async function deletePortfolioCase(id: number): Promise<SiteContentPayload> {
  await assertAdminAuth();
  await ensureCloudSeeded();

  const current = await readFirestoreContent();
  if (current.cases.length <= 1) {
    throw new Error('至少需要保留 1 个作品集展示项');
  }

  const docId = caseDocId(id);
  try {
    await deleteDoc(doc(getAdminDb(), CASES_COLLECTION, docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${CASES_COLLECTION}/${docId}`);
  }

  const fresh = await readFirestoreContent();
  const payload = { config: fresh.config, cases: fresh.cases };
  writeCachedSiteContent(payload);
  return payload;
}

export async function reorderPortfolioCases(ids: number[]): Promise<SiteContentPayload> {
  await assertAdminAuth();
  await ensureCloudSeeded();

  const adminDb = getAdminDb();
  const batch = writeBatch(adminDb);
  ids.forEach((cid, idx) => {
    batch.update(doc(adminDb, CASES_COLLECTION, caseDocId(cid)), {
      order: idx + 1,
      updatedAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, CASES_COLLECTION);
  }

  const fresh = await readFirestoreContent();
  const payload = { config: fresh.config, cases: fresh.cases };
  writeCachedSiteContent(payload);
  return payload;
}

export async function resetSiteDefaults(): Promise<SiteContentPayload> {
  await assertAdminAuth();

  const current = await readFirestoreContent();
  const adminDb = getAdminDb();
  const batch = writeBatch(adminDb);

  const sanitizedCfg = buildSanitizedConfigDoc(DEFAULT_CONFIG, DEFAULT_CONFIG);
  batch.set(doc(adminDb, SITE_CONFIG_COLLECTION, SITE_CONFIG_DOC_ID), {
    ...sanitizedCfg,
    updatedAt: serverTimestamp(),
  });

  // Delete all existing cloud case docs
  for (const existing of current.cases) {
    batch.delete(doc(adminDb, CASES_COLLECTION, caseDocId(existing.id)));
  }

  // Re-create default cases
  for (const item of DEFAULT_CASES) {
    const docData = buildSanitizedCaseDoc({
      id: item.id,
      order: item.order,
      title: item.title,
      client: item.client,
      category: item.category,
      year: item.year,
      desc_key: item.desc_key,
      description: item.description,
      video_url: item.video_url,
      external_link: item.external_link || '',
    });
    batch.set(doc(adminDb, CASES_COLLECTION, caseDocId(item.id)), docData);
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${SITE_CONFIG_COLLECTION}/${SITE_CONFIG_DOC_ID}`);
  }

  const fresh = await readFirestoreContent();
  const payload = { config: fresh.config, cases: fresh.cases };
  writeCachedSiteContent(payload);
  return payload;
}

export async function uploadMediaFile(
  file: File,
  category: string,
  onProgress?: (pct: number) => void
): Promise<{ url: string; filename: string; size: number; content_type: string }> {
  await assertAdminAuth();
  return uploadCloudMedia(file, category, onProgress);
}

export async function uploadResumePdfFile(
  file: File,
  onProgress?: (pct: number) => void
): Promise<ResumePdfMeta> {
  await assertAdminAuth();
  return uploadResumePdf(file, onProgress);
}

export async function removeResumePdfFile(): Promise<void> {
  await assertAdminAuth();
  return deleteResumePdf();
}

export async function fetchSiteOnlineStatus(): Promise<{ offline: boolean; message: string }> {
  const markerRef = doc(publicDb, MEDIA_COLLECTION, SITE_OFFLINE_DOC_ID);
  const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  try {
    const snap = isBrowserOffline
      ? await getDocFromCache(markerRef)
      : await getDocFromServer(markerRef).catch((err) => {
          if (isOfflineFirestoreError(err)) {
            return getDocFromCache(markerRef);
          }
          throw err;
        });

    if (snap.exists()) {
      const data = snap.data() as { filename?: unknown };
      const msg =
        typeof data.filename === 'string' && data.filename.trim()
          ? data.filename.trim()
          : DEFAULT_OFFLINE_MESSAGE;
      siteOfflineRef.value = true;
      siteOfflineMessageRef.value = msg;
      writeCachedSiteStatus(true, msg);
      return { offline: true, message: msg };
    }

    siteOfflineRef.value = false;
    siteOfflineMessageRef.value = '';
    writeCachedSiteStatus(false, '');
    return { offline: false, message: '' };
  } catch (err) {
    if (isOfflineFirestoreError(err)) {
      // Network is unavailable; preserve last known status from cache
      return { offline: siteOfflineRef.value, message: siteOfflineMessageRef.value };
    }
    // Non-existent marker triggers permission-denied under existing().isPublished == true -> site is online
    siteOfflineRef.value = false;
    siteOfflineMessageRef.value = '';
    writeCachedSiteStatus(false, '');
    return { offline: false, message: '' };
  }
}

export async function setSiteOfflineStatus(
  offline: boolean,
  message = DEFAULT_OFFLINE_MESSAGE
): Promise<{ offline: boolean; message: string }> {
  await assertAdminAuth();
  const adminDb = getAdminDb();
  const markerRef = doc(adminDb, MEDIA_COLLECTION, SITE_OFFLINE_DOC_ID);
  const markerPath = `${MEDIA_COLLECTION}/${SITE_OFFLINE_DOC_ID}`;

  if (offline) {
    const safeMsg = clampStr(message.trim() || DEFAULT_OFFLINE_MESSAGE, 180, DEFAULT_OFFLINE_MESSAGE);
    // Delete any existing marker first since media_assets rules disallow update
    await deleteDoc(markerRef).catch(() => {});
    try {
      await setDoc(markerRef, {
        category: 'site_status',
        filename: safeMsg,
        contentType: 'text/plain',
        size: 1,
        chunkCount: 1,
        isPublished: true,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, markerPath);
    }
    siteOfflineRef.value = true;
    siteOfflineMessageRef.value = safeMsg;
    writeCachedSiteStatus(true, safeMsg);
    return { offline: true, message: safeMsg };
  }

  try {
    await deleteDoc(markerRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, markerPath);
  }
  siteOfflineRef.value = false;
  siteOfflineMessageRef.value = '';
  writeCachedSiteStatus(false, '');
  return { offline: false, message: '' };
}
