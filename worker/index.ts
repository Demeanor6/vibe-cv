import firebaseConfig from '../firebase-applet-config.json';

const PROJECT_ID = firebaseConfig.projectId;
const DATABASE_ID = firebaseConfig.firestoreDatabaseId;
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents`;
const ASSET_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const RESUME_PDF_ASSET_ID = 'resume_pdf_current';

type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { nullValue: null }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

function decodeValue(val: FirestoreValue | undefined): unknown {
  if (!val || typeof val !== 'object') return null;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return Array.isArray(val.arrayValue?.values)
      ? val.arrayValue.values.map((v) => decodeValue(v))
      : [];
  }
  if ('mapValue' in val) {
    return decodeFields(val.mapValue?.fields);
  }
  return null;
}

function decodeFields(fields: Record<string, FirestoreValue> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeValue(v);
  }
  return out;
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const len = binary.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function jsonResponse(data: unknown, status = 200, cacheControl = 'no-store'): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
    },
  });
}

async function fetchJsonWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function handleContent(request: Request, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const forceRefresh = url.searchParams.get('refresh') === '1';
  const cache = caches.default;
  const cacheKey = new Request(`${url.origin}/api/cloud/content`, { method: 'GET' });

  const cached = !forceRefresh ? await cache.match(cacheKey) : undefined;
  if (cached) {
    return cached;
  }

  try {
    const [cfgRes, casesRes] = await Promise.all([
      fetchJsonWithTimeout(`${FIRESTORE_BASE}/site_config/main`),
      fetchJsonWithTimeout(`${FIRESTORE_BASE}:runQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'portfolio_cases' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'isPublished' },
                op: 'EQUAL',
                value: { booleanValue: true },
              },
            },
          },
        }),
      }),
    ]);

    if (!cfgRes.ok && cfgRes.status !== 404) {
      throw new Error(`site_config HTTP ${cfgRes.status}`);
    }
    if (!casesRes.ok) {
      throw new Error(`portfolio_cases HTTP ${casesRes.status}`);
    }

    let hasConfig = false;
    let config: Record<string, unknown> | null = null;
    if (cfgRes.ok) {
      const cfgDoc = (await cfgRes.json()) as { fields?: Record<string, FirestoreValue> };
      if (cfgDoc?.fields) {
        hasConfig = true;
        config = decodeFields(cfgDoc.fields);
      }
    }

    const queryRows = (await casesRes.json()) as Array<{
      document?: { fields?: Record<string, FirestoreValue> };
    }>;
    const cases: Record<string, unknown>[] = [];
    if (Array.isArray(queryRows)) {
      for (const row of queryRows) {
        if (row?.document?.fields) {
          cases.push(decodeFields(row.document.fields));
        }
      }
    }

    const payload = {
      hasConfig,
      hasCases: cases.length > 0,
      config,
      cases,
    };

    const response = jsonResponse(
      payload,
      200,
      'public, max-age=30, s-maxage=180, stale-while-revalidate=600, stale-if-error=86400'
    );
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  } catch (err) {
    // Serve stale cached copy if available on upstream error
    const stale = await cache.match(cacheKey);
    if (stale) {
      return stale;
    }
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Failed to fetch cloud content' },
      502,
      'no-store'
    );
  }
}

async function handleMedia(
  request: Request,
  assetId: string,
  ctx: ExecutionContext
): Promise<Response> {
  if (!ASSET_ID_RE.test(assetId)) {
    return jsonResponse({ error: 'Invalid asset ID' }, 400);
  }

  const url = new URL(request.url);
  const isMetaOnly = url.searchParams.get('meta') === '1';
  const isResumePdf = assetId === RESUME_PDF_ASSET_ID;
  const cache = caches.default;
  const cacheKey = new Request(
    `${url.origin}/api/cloud/media/${assetId}${isMetaOnly ? '?meta=1' : ''}`,
    { method: 'GET' }
  );

  const cached = await cache.match(cacheKey);
  if (cached) {
    return cached;
  }

  try {
    const manifestRes = await fetchJsonWithTimeout(`${FIRESTORE_BASE}/media_assets/${assetId}`);
    if (manifestRes.status === 404 || manifestRes.status === 403) {
      if (isMetaOnly) {
        const notFoundMeta = jsonResponse({ exists: false }, 200, 'public, max-age=30, s-maxage=60');
        ctx.waitUntil(cache.put(cacheKey, notFoundMeta.clone()));
        return notFoundMeta;
      }
      return jsonResponse({ error: 'Asset not found' }, 404);
    }
    if (!manifestRes.ok) {
      throw new Error(`manifest HTTP ${manifestRes.status}`);
    }

    const manifestDoc = (await manifestRes.json()) as { fields?: Record<string, FirestoreValue> };
    const manifest = decodeFields(manifestDoc.fields);
    if (manifest.isPublished !== true) {
      return isMetaOnly
        ? jsonResponse({ exists: false }, 200, 'public, max-age=30, s-maxage=60')
        : jsonResponse({ error: 'Asset not published' }, 404);
    }

    const filename = typeof manifest.filename === 'string' ? manifest.filename : `${assetId}.bin`;
    const contentType =
      typeof manifest.contentType === 'string' && manifest.contentType
        ? manifest.contentType
        : 'application/octet-stream';
    const size = Number(manifest.size) || 0;
    const chunkCount = Math.max(0, Math.min(60, Number(manifest.chunkCount) || 0));
    const updatedAt = typeof manifest.updatedAt === 'string' ? manifest.updatedAt : null;

    if (isMetaOnly) {
      const metaRes = jsonResponse(
        { exists: true, filename, contentType, size, updatedAt },
        200,
        isResumePdf
          ? 'public, max-age=30, s-maxage=120, stale-while-revalidate=300'
          : 'public, max-age=3600, s-maxage=86400'
      );
      ctx.waitUntil(cache.put(cacheKey, metaRes.clone()));
      return metaRes;
    }

    if (chunkCount <= 0) {
      return jsonResponse({ error: 'Empty asset' }, 404);
    }

    // Fetch all chunks with 8-worker concurrency pool
    const parts: Uint8Array[] = new Array(chunkCount);
    let cursor = 0;
    const concurrency = Math.min(8, chunkCount);

    const worker = async () => {
      while (cursor < chunkCount) {
        const idx = cursor;
        cursor += 1;
        const chunkRes = await fetchJsonWithTimeout(
          `${FIRESTORE_BASE}/media_assets/${assetId}/chunks/chunk_${idx}`,
          {},
          12000
        );
        if (!chunkRes.ok) {
          throw new Error(`chunk_${idx} HTTP ${chunkRes.status}`);
        }
        const chunkDoc = (await chunkRes.json()) as { fields?: Record<string, FirestoreValue> };
        const data = chunkDoc.fields?.data;
        if (!data || !('stringValue' in data)) {
          throw new Error(`chunk_${idx} missing data`);
        }
        parts[idx] = base64ToUint8(data.stringValue);
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    let totalLen = 0;
    for (const p of parts) totalLen += p.byteLength;
    const combined = new Uint8Array(totalLen);
    let offset = 0;
    for (const p of parts) {
      combined.set(p, offset);
      offset += p.byteLength;
    }

    const cacheControl = isResumePdf
      ? 'public, max-age=60, s-maxage=180, stale-while-revalidate=600'
      : 'public, max-age=31536000, immutable';

    const binaryRes = new Response(combined, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(combined.byteLength),
        'Cache-Control': cacheControl,
        'X-Asset-Filename': encodeURIComponent(filename),
      },
    });

    ctx.waitUntil(cache.put(cacheKey, binaryRes.clone()));
    return binaryRes;
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Failed to fetch cloud media' },
      502,
      'no-store'
    );
  }
}

async function handlePurge(request: Request): Promise<Response> {
  const origin = new URL(request.url).origin;
  const cache = caches.default;
  await Promise.all([
    cache.delete(new Request(`${origin}/api/cloud/content`, { method: 'GET' })),
    cache.delete(new Request(`${origin}/api/cloud/media/${RESUME_PDF_ASSET_ID}`, { method: 'GET' })),
    cache.delete(
      new Request(`${origin}/api/cloud/media/${RESUME_PDF_ASSET_ID}?meta=1`, { method: 'GET' })
    ),
  ]);
  return jsonResponse({ ok: true }, 200, 'no-store');
}

export default {
  async fetch(request: Request, _env: unknown, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === 'GET' && pathname === '/api/cloud/content') {
      return handleContent(request, ctx);
    }

    if (request.method === 'GET' && pathname.startsWith('/api/cloud/media/')) {
      const assetId = pathname.slice('/api/cloud/media/'.length).replace(/\/+$/, '');
      return handleMedia(request, assetId, ctx);
    }

    if (request.method === 'POST' && pathname === '/api/cloud/purge') {
      return handlePurge(request);
    }

    return new Response('Not Found', { status: 404 });
  },
};
