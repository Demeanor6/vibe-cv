import { reactive, ref } from 'vue';
import {
  deleteDoc,
  doc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  serverTimestamp,
  setDoc,
  type Timestamp,
} from 'firebase/firestore';
import {
  OperationType,
  getAdminDb,
  handleFirestoreError,
  isOfflineFirestoreError,
  publicDb,
} from '@/firebase';
import type { SiteContentPayload } from '@/types/cms';

export const CLOUD_MEDIA_PREFIX = 'cloud-media://';
export const RESUME_PDF_ASSET_ID = 'resume_pdf_current';
export const RESUME_PDF_CLOUD_URL = `${CLOUD_MEDIA_PREFIX}${RESUME_PDF_ASSET_ID}`;

export interface ResumePdfMeta {
  filename: string;
  size: number;
  updatedAt: string | null;
}

export const resumePdfMetaRef = ref<ResumePdfMeta | null>(null);
export const resumePdfCheckedRef = ref(false);

const MEDIA_COLLECTION = 'media_assets';
const CHUNKS_SUBCOLLECTION = 'chunks';
const RAW_CHUNK_BYTES = 450_000; // Base64 length <= 600,000 chars (well within 700,000 rule limit & 1 MiB doc cap)
const MAX_MEDIA_BYTES = 20 * 1024 * 1024; // 20 MB cap for direct cloud database upload
const MAX_CHUNK_COUNT = 60;

const IDB_NAME = 'hrw_cloud_media_cache';
const IDB_VERSION = 1;
const IDB_STORE = 'assets';

interface CachedAssetRecord {
  id: string;
  blob: Blob;
  contentType: string;
  cachedAt: number;
}

const blobUrlCache = reactive<Record<string, string>>({});
const mediaLoadProgress = reactive<Record<string, number>>({});
const pendingResolves = new Map<string, Promise<string>>();
const failedResolves = new Map<string, number>();
const FAILED_RETRY_COOLDOWN_MS = 15_000;
let idbPromise: Promise<IDBDatabase | null> | null = null;
let preloadGeneration = 0;

export function isCloudMediaUrl(url: string | null | undefined): boolean {
  return typeof url === 'string' && url.startsWith(CLOUD_MEDIA_PREFIX);
}

export function extractCloudMediaId(url: string): string {
  return url.slice(CLOUD_MEDIA_PREFIX.length).trim();
}

function openMediaIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (idbPromise) return idbPromise;

  idbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(IDB_STORE)) {
          database.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return idbPromise;
}

async function readFromIdb(assetId: string): Promise<CachedAssetRecord | null> {
  try {
    const database = await openMediaIdb();
    if (!database) return null;
    return await new Promise<CachedAssetRecord | null>((resolve) => {
      const tx = database.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(assetId);
      req.onsuccess = () => resolve((req.result as CachedAssetRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writeToIdb(assetId: string, blob: Blob, contentType: string): Promise<void> {
  try {
    const database = await openMediaIdb();
    if (!database) return;
    await new Promise<void>((resolve) => {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put({
        id: assetId,
        blob,
        contentType,
        cachedAt: Date.now(),
      } satisfies CachedAssetRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IndexedDB quota/privacy mode failures
  }
}

async function deleteFromIdb(assetId: string): Promise<void> {
  try {
    const database = await openMediaIdb();
    if (!database) return;
    await new Promise<void>((resolve) => {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.delete(assetId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IndexedDB errors
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  const step = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function base64ToUint8(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const len = binary.length;
  const out = new Uint8Array(new ArrayBuffer(len));
  for (let i = 0; i < len; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function inferContentType(file: File): string {
  if (file.type && file.type.includes('/')) {
    return file.type.toLowerCase();
  }
  const name = file.name.toLowerCase();
  if (name.endsWith('.mp4') || name.endsWith('.m4v')) return 'video/mp4';
  if (name.endsWith('.webm')) return 'video/webm';
  if (name.endsWith('.mov')) return 'video/quicktime';
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.webp')) return 'image/webp';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  if (name.endsWith('.gif')) return 'image/gif';
  if (name.endsWith('.svg')) return 'image/svg+xml';
  return 'application/octet-stream';
}

function sanitizeCategory(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  return cleaned || 'media';
}

function generateAssetId(category: string): string {
  const prefix = sanitizeCategory(category);
  const stamp = Date.now().toString(36);
  const bytes = new Uint8Array(4);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${stamp}_${hex}`;
}

async function optimizeImageFile(
  file: File,
  category: string,
  contentType: string
): Promise<{ blob: Blob; contentType: string; filename: string }> {
  // Keep vector SVG and animated GIF untouched
  if (contentType === 'image/svg+xml' || contentType === 'image/gif') {
    return { blob: file, contentType, filename: file.name };
  }

  const maxDim = category === 'badge_photo' ? 960 : 1920;
  const objectUrl = URL.createObjectURL(file);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('无法解析该图片文件'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) {
      return { blob: file, contentType, filename: file.name };
    }

    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));

    // If image is already compact and within dimensions, keep original
    if (scale === 1 && file.size <= 350_000) {
      return { blob: file, contentType, filename: file.name };
    }

    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { blob: file, contentType, filename: file.name };
    }

    // Clear with transparent background so PNG/WebP cutouts retain alpha
    ctx.clearRect(0, 0, dstW, dstH);
    ctx.drawImage(img, 0, 0, dstW, dstH);

    const webpBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.86)
    );

    if (webpBlob && webpBlob.size > 0 && (webpBlob.size < file.size || scale < 1)) {
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
      return {
        blob: webpBlob,
        contentType: 'image/webp',
        filename: `${baseName}.webp`,
      };
    }

    return { blob: file, contentType, filename: file.name };
  } catch {
    return { blob: file, contentType, filename: file.name };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function uploadCloudMedia(
  file: File,
  category: string,
  onProgress?: (pct: number) => void
): Promise<{ url: string; filename: string; size: number; content_type: string }> {
  const cleanCategory = sanitizeCategory(category);
  const rawType = inferContentType(file);
  const isImage = rawType.startsWith('image/');
  const isVideo = rawType.startsWith('video/');

  if (!isImage && !isVideo) {
    throw new Error('仅支持上传图片（PNG / JPG / WebP / GIF / SVG）或视频（MP4 / WebM / MOV）文件。');
  }

  onProgress?.(5);

  let finalBlob: Blob = file;
  let finalType = rawType;
  let finalName = file.name || `${cleanCategory}.${isVideo ? 'mp4' : 'webp'}`;

  if (isImage) {
    const optimized = await optimizeImageFile(file, cleanCategory, rawType);
    finalBlob = optimized.blob;
    finalType = optimized.contentType;
    finalName = optimized.filename;
    onProgress?.(12);
  }

  if (finalBlob.size <= 0) {
    throw new Error('所选文件为空，请重新选择有效素材。');
  }

  if (finalBlob.size > MAX_MEDIA_BYTES) {
    const mb = (finalBlob.size / (1024 * 1024)).toFixed(1);
    throw new Error(
      `文件体积为 ${mb} MB，超出云数据库单文件直传上限（20 MB）。建议压缩视频码率后上传，或直接填写外部 HTTPS 视频链接。`
    );
  }

  const buffer = await finalBlob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkCount = Math.max(1, Math.ceil(bytes.length / RAW_CHUNK_BYTES));

  if (chunkCount > MAX_CHUNK_COUNT) {
    throw new Error('文件分片数量超出限制，请压缩后再试。');
  }

  const assetId = generateAssetId(cleanCategory);
  const safeFilename = finalName.slice(0, 180);
  const manifestPath = `${MEDIA_COLLECTION}/${assetId}`;

  const adminDb = getAdminDb();

  // 1. Write parent manifest first (required by Firestore security rules Pillar 1 gate)
  try {
    await setDoc(doc(adminDb, MEDIA_COLLECTION, assetId), {
      category: cleanCategory,
      filename: safeFilename,
      contentType: finalType.slice(0, 100),
      size: bytes.length,
      chunkCount,
      isPublished: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, manifestPath);
  }

  onProgress?.(18);

  // 2. Upload chunks with concurrency = 3 for smooth speed & progress feedback
  let completedChunks = 0;
  const concurrency = 3;
  let nextIdx = 0;

  const uploadWorker = async () => {
    while (nextIdx < chunkCount) {
      const idx = nextIdx;
      nextIdx += 1;

      const start = idx * RAW_CHUNK_BYTES;
      const end = Math.min(start + RAW_CHUNK_BYTES, bytes.length);
      const b64 = uint8ToBase64(bytes.subarray(start, end));
      const chunkId = `chunk_${idx}`;
      const chunkPath = `${MEDIA_COLLECTION}/${assetId}/${CHUNKS_SUBCOLLECTION}/${chunkId}`;

      try {
        await setDoc(doc(adminDb, MEDIA_COLLECTION, assetId, CHUNKS_SUBCOLLECTION, chunkId), {
          index: idx,
          data: b64,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, chunkPath);
      }

      completedChunks += 1;
      const pct = 18 + Math.round((completedChunks / chunkCount) * 78);
      onProgress?.(Math.min(96, pct));
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, chunkCount) }, () => uploadWorker()));

  const cloudUrl = `${CLOUD_MEDIA_PREFIX}${assetId}`;
  failedResolves.delete(cloudUrl);

  // Immediately cache Blob in memory & IndexedDB so admin preview renders in 0ms
  const blobUrl = URL.createObjectURL(finalBlob);
  blobUrlCache[cloudUrl] = blobUrl;
  void writeToIdb(assetId, finalBlob, finalType);

  onProgress?.(100);

  return {
    url: cloudUrl,
    filename: safeFilename,
    size: bytes.length,
    content_type: finalType,
  };
}

async function fetchViaCloudMediaProxy(
  assetId: string,
  trimmedUrl: string
): Promise<{ blob: Blob; contentType: string } | null> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return null;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(`/api/cloud/media/${encodeURIComponent(assetId)}`, {
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || 'application/octet-stream';
    // Guard against SPA index.html fallback when running without Worker
    if (contentType.includes('text/html')) return null;

    const totalBytes = Number(res.headers.get('content-length')) || 0;
    if (totalBytes > 0 && res.body) {
      const reader = res.body.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          const copy = new Uint8Array(new ArrayBuffer(value.byteLength));
          copy.set(value);
          chunks.push(copy);
          received += value.byteLength;
          mediaLoadProgress[trimmedUrl] = Math.min(96, Math.round((received / totalBytes) * 90) + 5);
        }
      }
      return { blob: new Blob(chunks, { type: contentType }), contentType };
    }

    const blob = await res.blob();
    if (blob.size <= 0) return null;
    return { blob, contentType };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function ensureDisplayMediaUrl(rawUrl: string | null | undefined): Promise<string> {
  if (!rawUrl || !rawUrl.trim()) return '';
  const trimmed = rawUrl.trim();
  if (!isCloudMediaUrl(trimmed)) return trimmed;

  if (blobUrlCache[trimmed]) {
    return blobUrlCache[trimmed];
  }

  const inflight = pendingResolves.get(trimmed);
  if (inflight) return inflight;

  const task = (async (): Promise<string> => {
    const assetId = extractCloudMediaId(trimmed);
    if (!assetId) return '';

    // 1. Check local IndexedDB cache first for instant repeat loads
    const cached = await readFromIdb(assetId);
    if (cached?.blob) {
      const objectUrl = URL.createObjectURL(cached.blob);
      blobUrlCache[trimmed] = objectUrl;
      mediaLoadProgress[trimmed] = 100;
      return objectUrl;
    }

    mediaLoadProgress[trimmed] = 5;

    // 2. Try same-origin Cloudflare Worker proxy + Edge Cache first (fast & works without VPN)
    const proxied = await fetchViaCloudMediaProxy(assetId, trimmed);
    if (proxied) {
      failedResolves.delete(trimmed);
      const objectUrl = URL.createObjectURL(proxied.blob);
      blobUrlCache[trimmed] = objectUrl;
      mediaLoadProgress[trimmed] = 100;
      void writeToIdb(assetId, proxied.blob, proxied.contentType);
      return objectUrl;
    }

    // 3. Fallback: fetch manifest and chunk_0 directly from Firestore (e.g. local Vite dev)
    const manifestPath = `${MEDIA_COLLECTION}/${assetId}`;
    const firstChunkId = 'chunk_0';
    const firstChunkPath = `${MEDIA_COLLECTION}/${assetId}/${CHUNKS_SUBCOLLECTION}/${firstChunkId}`;

    let manifestData: Record<string, unknown> | null = null;
    let firstChunkBytes: Uint8Array<ArrayBuffer> | null = null;

    try {
      const [manifestSnap, firstChunkSnap] = await Promise.all([
        getDoc(doc(publicDb, MEDIA_COLLECTION, assetId)),
        getDoc(doc(publicDb, MEDIA_COLLECTION, assetId, CHUNKS_SUBCOLLECTION, firstChunkId)).catch(
          () => null
        ),
      ]);

      if (!manifestSnap.exists()) {
        failedResolves.set(trimmed, Date.now());
        return '';
      }
      manifestData = manifestSnap.data() as Record<string, unknown>;

      if (firstChunkSnap && firstChunkSnap.exists()) {
        const rawFirst = firstChunkSnap.data() as { data?: unknown };
        if (typeof rawFirst.data === 'string') {
          firstChunkBytes = base64ToUint8(rawFirst.data);
        }
      }
    } catch (error) {
      failedResolves.set(trimmed, Date.now());
      if (!isOfflineFirestoreError(error)) {
        try {
          handleFirestoreError(error, OperationType.GET, manifestPath);
        } catch {
          // Logged via handleFirestoreError; return empty gracefully so UI never crashes
        }
      }
      return '';
    }

    const chunkCount = Math.max(0, Math.min(MAX_CHUNK_COUNT, Number(manifestData.chunkCount) || 0));
    const contentType =
      typeof manifestData.contentType === 'string' && manifestData.contentType
        ? manifestData.contentType
        : 'application/octet-stream';

    if (chunkCount <= 0) {
      failedResolves.set(trimmed, Date.now());
      return '';
    }

    // 3. Fetch any remaining chunks using a sliding-window concurrency pool (8 workers)
    // so fast chunks immediately pull the next chunk without waiting on stragglers.
    const parts: Uint8Array<ArrayBuffer>[] = new Array(chunkCount);
    const missingIndices: number[] = [];
    let completedCount = 0;

    if (firstChunkBytes) {
      parts[0] = firstChunkBytes;
      completedCount = 1;
      mediaLoadProgress[trimmed] = Math.min(95, Math.round((completedCount / chunkCount) * 90) + 5);
    } else {
      missingIndices.push(0);
    }
    for (let i = 1; i < chunkCount; i += 1) {
      missingIndices.push(i);
    }

    const concurrency = Math.min(8, Math.max(1, missingIndices.length));
    let cursor = 0;
    try {
      const worker = async () => {
        while (cursor < missingIndices.length) {
          const idx = missingIndices[cursor];
          cursor += 1;
          const chunkId = `chunk_${idx}`;
          const chunkPath =
            idx === 0
              ? firstChunkPath
              : `${MEDIA_COLLECTION}/${assetId}/${CHUNKS_SUBCOLLECTION}/${chunkId}`;
          try {
            const snap = await getDoc(
              doc(publicDb, MEDIA_COLLECTION, assetId, CHUNKS_SUBCOLLECTION, chunkId)
            );
            if (!snap.exists()) {
              throw new Error(`Missing media chunk ${chunkId}`);
            }
            const data = snap.data() as { data?: unknown };
            if (typeof data.data !== 'string') {
              throw new Error(`Invalid media chunk ${chunkId}`);
            }
            parts[idx] = base64ToUint8(data.data);
            completedCount += 1;
            mediaLoadProgress[trimmed] = Math.min(
              96,
              Math.round((completedCount / chunkCount) * 90) + 5
            );
          } catch (error) {
            if (isOfflineFirestoreError(error)) {
              throw error;
            }
            handleFirestoreError(error, OperationType.GET, chunkPath);
          }
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => worker()));
    } catch {
      failedResolves.set(trimmed, Date.now());
      delete mediaLoadProgress[trimmed];
      return '';
    }

    failedResolves.delete(trimmed);
    const blob = new Blob(parts, { type: contentType });
    const objectUrl = URL.createObjectURL(blob);
    blobUrlCache[trimmed] = objectUrl;
    mediaLoadProgress[trimmed] = 100;
    void writeToIdb(assetId, blob, contentType);
    return objectUrl;
  })();

  pendingResolves.set(trimmed, task);
  try {
    return await task;
  } finally {
    pendingResolves.delete(trimmed);
  }
}

export function peekDisplayMediaUrl(rawUrl: string | null | undefined): string {
  if (!rawUrl || !rawUrl.trim()) return '';
  const trimmed = rawUrl.trim();
  if (!isCloudMediaUrl(trimmed)) return trimmed;
  return blobUrlCache[trimmed] || '';
}

export function getMediaLoadProgress(rawUrl: string | null | undefined): number {
  if (!rawUrl || !rawUrl.trim()) return 0;
  const trimmed = rawUrl.trim();
  if (!isCloudMediaUrl(trimmed)) return 0;
  if (blobUrlCache[trimmed]) return 100;
  return mediaLoadProgress[trimmed] || 0;
}

export function getDisplayMediaUrl(rawUrl: string | null | undefined): string {
  if (!rawUrl || !rawUrl.trim()) return '';
  const trimmed = rawUrl.trim();
  if (!isCloudMediaUrl(trimmed)) return trimmed;

  const cached = blobUrlCache[trimmed];
  if (cached) return cached;

  const failedAt = failedResolves.get(trimmed);
  if (failedAt === undefined || Date.now() - failedAt > FAILED_RETRY_COOLDOWN_MS) {
    void ensureDisplayMediaUrl(trimmed);
  }
  return '';
}

export function preloadPayloadMedia(payload: SiteContentPayload): void {
  const generation = ++preloadGeneration;
  const heroImages = new Set<string>();
  const primaryVideos = new Set<string>();
  const secondaryVideos: string[] = [];

  const cfg = payload.config;
  if (cfg) {
    [
      cfg.hero_plate_url,
      cfg.hero_cutout_url,
      cfg.badge_image_url,
      cfg.badge_photo_url,
      cfg.case_plate_url,
    ].forEach((u) => {
      if (isCloudMediaUrl(u)) heroImages.add(u.trim());
    });
    if (isCloudMediaUrl(cfg.transition_video_url)) {
      primaryVideos.add(cfg.transition_video_url.trim());
    }
  }

  if (Array.isArray(payload.cases)) {
    payload.cases.forEach((c, idx) => {
      if (!isCloudMediaUrl(c.video_url)) return;
      const u = c.video_url.trim();
      if (idx === 0) {
        primaryVideos.add(u);
      } else if (!primaryVideos.has(u) && !secondaryVideos.includes(u)) {
        secondaryVideos.push(u);
      }
    });
  }

  void (async () => {
    // Stage 0: Hero images first so above-the-fold visuals paint immediately
    if (heroImages.size) {
      await Promise.all(Array.from(heroImages, (u) => ensureDisplayMediaUrl(u).catch(() => '')));
    }
    if (generation !== preloadGeneration) return;

    // Stage 1: First portfolio video + transition clip get full bandwidth before background cases
    if (primaryVideos.size) {
      await Promise.all(Array.from(primaryVideos, (u) => ensureDisplayMediaUrl(u).catch(() => '')));
    }
    if (generation !== preloadGeneration) return;

    // Stage 2: Remaining portfolio videos sequentially in the background so they never starve case #0
    for (const u of secondaryVideos) {
      if (generation !== preloadGeneration) return;
      await ensureDisplayMediaUrl(u).catch(() => '');
    }
  })();
}

function parseResumePdfMeta(raw: Record<string, unknown>): ResumePdfMeta | null {
  const filename = typeof raw.filename === 'string' && raw.filename.trim() ? raw.filename.trim() : '';
  const size = Number(raw.size) || 0;
  if (!filename || size <= 0) return null;

  let updatedAt: string | null = null;
  const ts = raw.updatedAt as Timestamp | string | undefined;
  if (ts && typeof ts === 'object' && 'toDate' in ts && typeof ts.toDate === 'function') {
    updatedAt = ts.toDate().toISOString();
  } else if (typeof ts === 'string') {
    updatedAt = ts;
  }

  return { filename, size, updatedAt };
}

export async function fetchResumePdfMeta(): Promise<ResumePdfMeta | null> {
  // 1. Try same-origin Cloudflare Edge-cached proxy first
  if (typeof window !== 'undefined' && typeof fetch !== 'undefined') {
    try {
      const res = await fetch(`/api/cloud/media/${RESUME_PDF_ASSET_ID}?meta=1`);
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = (await res.json()) as {
          exists?: boolean;
          filename?: string;
          size?: number;
          updatedAt?: string | null;
        };
        if (data && typeof data.exists === 'boolean') {
          const meta = data.exists ? parseResumePdfMeta(data as Record<string, unknown>) : null;
          resumePdfMetaRef.value = meta;
          resumePdfCheckedRef.value = true;
          return meta;
        }
      }
    } catch {
      // Fall through to direct Firestore read
    }
  }

  // 2. Fallback to direct Firestore read
  const refDoc = doc(publicDb, MEDIA_COLLECTION, RESUME_PDF_ASSET_ID);
  const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  try {
    const snap = isBrowserOffline
      ? await getDocFromCache(refDoc)
      : await getDocFromServer(refDoc).catch(() => getDocFromCache(refDoc));
    if (!snap.exists()) {
      resumePdfMetaRef.value = null;
      resumePdfCheckedRef.value = true;
      return null;
    }
    const meta = parseResumePdfMeta(snap.data() as Record<string, unknown>);
    resumePdfMetaRef.value = meta;
    resumePdfCheckedRef.value = true;
    return meta;
  } catch {
    // Non-existent doc triggers permission-denied under existing().isPublished == true; treat as no PDF uploaded
    resumePdfMetaRef.value = null;
    resumePdfCheckedRef.value = true;
    return null;
  }
}

async function clearExistingResumePdfDocs(): Promise<void> {
  const adminDb = getAdminDb();
  const manifestRef = doc(adminDb, MEDIA_COLLECTION, RESUME_PDF_ASSET_ID);
  let oldChunkCount = 0;

  try {
    const existingSnap = await getDoc(manifestRef);
    if (existingSnap.exists()) {
      const data = existingSnap.data() as { chunkCount?: unknown };
      oldChunkCount = Math.max(0, Math.min(MAX_CHUNK_COUNT, Number(data.chunkCount) || 0));
    } else {
      return;
    }
  } catch {
    return;
  }

  // Delete child chunks first, then parent manifest
  const indices = Array.from({ length: oldChunkCount }, (_, i) => i);
  const concurrency = 4;
  let cursor = 0;
  const worker = async () => {
    while (cursor < indices.length) {
      const idx = indices[cursor];
      cursor += 1;
      await deleteDoc(
        doc(adminDb, MEDIA_COLLECTION, RESUME_PDF_ASSET_ID, CHUNKS_SUBCOLLECTION, `chunk_${idx}`)
      ).catch(() => {});
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, indices.length) }, () => worker()));
  await deleteDoc(manifestRef).catch(() => {});
}

export async function uploadResumePdf(
  file: File,
  onProgress?: (pct: number) => void
): Promise<ResumePdfMeta> {
  const isPdf =
    file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (!isPdf) {
    throw new Error('仅支持上传 PDF 格式（.pdf）的简历文件。');
  }
  if (file.size <= 0) {
    throw new Error('所选 PDF 文件为空，请重新选择。');
  }
  if (file.size > MAX_MEDIA_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(`PDF 文件体积为 ${mb} MB，超出云端直传上限（20 MB），请压缩后再上传。`);
  }

  onProgress?.(5);

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkCount = Math.max(1, Math.ceil(bytes.length / RAW_CHUNK_BYTES));
  if (chunkCount > MAX_CHUNK_COUNT) {
    throw new Error('PDF 文件分片数量超出限制，请压缩后再试。');
  }

  const rawName = (file.name || 'resume.pdf').trim();
  const safeFilename = (rawName.toLowerCase().endsWith('.pdf') ? rawName : `${rawName}.pdf`).slice(
    0,
    180
  );

  // Remove previous resume PDF (media_assets rules disallow update; delete + create cleanly replaces)
  await clearExistingResumePdfDocs();
  onProgress?.(14);

  const adminDb = getAdminDb();
  const manifestPath = `${MEDIA_COLLECTION}/${RESUME_PDF_ASSET_ID}`;

  try {
    await setDoc(doc(adminDb, MEDIA_COLLECTION, RESUME_PDF_ASSET_ID), {
      category: 'resume_pdf',
      filename: safeFilename,
      contentType: 'application/pdf',
      size: bytes.length,
      chunkCount,
      isPublished: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, manifestPath);
  }

  onProgress?.(20);

  let completedChunks = 0;
  const concurrency = 3;
  let nextIdx = 0;

  const uploadWorker = async () => {
    while (nextIdx < chunkCount) {
      const idx = nextIdx;
      nextIdx += 1;

      const start = idx * RAW_CHUNK_BYTES;
      const end = Math.min(start + RAW_CHUNK_BYTES, bytes.length);
      const b64 = uint8ToBase64(bytes.subarray(start, end));
      const chunkId = `chunk_${idx}`;
      const chunkPath = `${MEDIA_COLLECTION}/${RESUME_PDF_ASSET_ID}/${CHUNKS_SUBCOLLECTION}/${chunkId}`;

      try {
        await setDoc(
          doc(adminDb, MEDIA_COLLECTION, RESUME_PDF_ASSET_ID, CHUNKS_SUBCOLLECTION, chunkId),
          {
            index: idx,
            data: b64,
            updatedAt: serverTimestamp(),
          }
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, chunkPath);
      }

      completedChunks += 1;
      const pct = 20 + Math.round((completedChunks / chunkCount) * 76);
      onProgress?.(Math.min(96, pct));
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, chunkCount) }, () => uploadWorker()));

  // Refresh local caches immediately
  if (blobUrlCache[RESUME_PDF_CLOUD_URL]) {
    URL.revokeObjectURL(blobUrlCache[RESUME_PDF_CLOUD_URL]);
  }
  failedResolves.delete(RESUME_PDF_CLOUD_URL);
  const pdfBlob = new Blob([bytes], { type: 'application/pdf' });
  blobUrlCache[RESUME_PDF_CLOUD_URL] = URL.createObjectURL(pdfBlob);
  mediaLoadProgress[RESUME_PDF_CLOUD_URL] = 100;
  await writeToIdb(RESUME_PDF_ASSET_ID, pdfBlob, 'application/pdf');

  const meta: ResumePdfMeta = {
    filename: safeFilename,
    size: bytes.length,
    updatedAt: new Date().toISOString(),
  };
  resumePdfMetaRef.value = meta;
  resumePdfCheckedRef.value = true;
  if (typeof fetch !== 'undefined') {
    void fetch('/api/cloud/purge', { method: 'POST' }).catch(() => {});
  }
  onProgress?.(100);
  return meta;
}

export async function deleteResumePdf(): Promise<void> {
  await clearExistingResumePdfDocs();

  if (blobUrlCache[RESUME_PDF_CLOUD_URL]) {
    URL.revokeObjectURL(blobUrlCache[RESUME_PDF_CLOUD_URL]);
    delete blobUrlCache[RESUME_PDF_CLOUD_URL];
  }
  delete mediaLoadProgress[RESUME_PDF_CLOUD_URL];
  failedResolves.delete(RESUME_PDF_CLOUD_URL);
  await deleteFromIdb(RESUME_PDF_ASSET_ID);

  resumePdfMetaRef.value = null;
  resumePdfCheckedRef.value = true;
  if (typeof fetch !== 'undefined') {
    void fetch('/api/cloud/purge', { method: 'POST' }).catch(() => {});
  }
}

export async function downloadResumePdf(fallbackFilename = 'resume.pdf'): Promise<void> {
  const meta = resumePdfMetaRef.value ?? (await fetchResumePdfMeta());
  if (!meta) {
    throw new Error('暂未上传简历 PDF 文件。');
  }

  const blobUrl = await ensureDisplayMediaUrl(RESUME_PDF_CLOUD_URL);
  if (!blobUrl) {
    throw new Error('简历 PDF 下载失败，请检查网络后重试。');
  }

  const filename = meta.filename || fallbackFilename;
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
