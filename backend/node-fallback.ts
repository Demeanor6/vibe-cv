import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type express from 'express';

const ALLOWED_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.svg',
  '.mp4',
  '.webm',
  '.mov',
  '.m4v',
]);

const MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
};

const UPDATABLE_CONFIG_FIELDS = new Set([
  'site_title',
  'wordmark',
  'handwriting',
  'scroll_hint',
  'nav_studio',
  'nav_portfolio',
  'nav_resume',
  'nav_admin',
  'hero_plate_url',
  'hero_cutout_url',
  'badge_image_url',
  'badge_photo_url',
  'case_plate_url',
  'transition_video_url',
  'badge_title_line1',
  'badge_title_line2',
  'badge_year',
  'badge_role',
  'badge_rows',
  'resume',
]);

interface StoredCase {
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
}

interface StoreData {
  config: Record<string, unknown>;
  cases: StoredCase[];
  tokens: string[];
  nextCaseId: number;
}

function createDefaultConfig(): Record<string, unknown> {
  return {
    site_title: 'Haldoren — Motion Design Portfolio & CV',
    wordmark: 'HALDOREN',
    handwriting: 'motion-design',
    scroll_hint: 'scroll into the work',
    nav_studio: 'my studio',
    nav_portfolio: 'portfolio',
    nav_resume: 'resume',
    nav_admin: 'admin',
    hero_plate_url: '/media/plate.webp',
    hero_cutout_url: '/media/cut.webp',
    badge_image_url: '/media/badge.webp',
    badge_photo_url: '',
    case_plate_url: '/media/case-plate.webp',
    transition_video_url: '/media/transition.mp4',
    badge_title_line1: 'DESIGNER',
    badge_title_line2: 'CARD',
    badge_year: '2026',
    badge_role: 'ART DIRECTOR // DESIGNER',
    badge_rows: [
      { label: 'NAME', value: 'E. HALDOREN' },
      { label: 'FOCUS', value: 'MOTION DESIGN' },
      { label: 'TG', value: '@HALDOREN.MOTION' },
      { label: 'EMAIL', value: 'HI@HALDOREN.STUDIO' },
    ],
    resume: {
      name: 'E. Haldoren',
      role: 'Motion Designer & Interactive Art Director',
      location: 'Shanghai / Remote',
      availability: 'Open for 2026 commissions & senior roles',
      summary:
        'Focused on motion-driven web experiences, editorial art direction, and kinetic brand systems. Blending film camera language with real-time web engineering to build memorable product stories and interactive portfolios.',
      email: 'hi@haldoren.studio',
      wechat: 'haldoren_motion',
      website: 'haldoren.studio',
      experience: [
        {
          period: '2024 — PRESENT',
          role: 'Independent Motion & Interactive Director',
          company: 'Haldoren Studio',
          location: 'Shanghai / Remote',
          highlights: [
            'Directed interactive launch films and scroll-choreographed web flagships for fashion, archive, and creative tech clients.',
            'Built bespoke Web Animations, video-driven camera transitions, and kinetic typography systems with 60fps desktop & mobile parity.',
          ],
        },
        {
          period: '2021 — 2024',
          role: 'Senior Motion Designer',
          company: 'Atelier Nord Digital',
          location: 'Berlin / Hybrid',
          highlights: [
            'Led motion language and interactive prototyping across 14+ international brand launches and digital lookbooks.',
            'Established reusable motion guidelines bridging After Effects, Cinema 4D, and frontend CSS/WebGL teams.',
          ],
        },
        {
          period: '2019 — 2021',
          role: 'Visual & Motion Designer',
          company: 'Kinoform Lab',
          location: 'Shanghai',
          highlights: [
            'Crafted title sequences, exhibition visuals, and kinetic identity systems for cultural archives and independent directors.',
          ],
        },
      ],
      education: [
        {
          period: '2015 — 2019',
          degree: 'B.A. in Visual Communication & Motion Design',
          school: 'Academy of Art & Digital Media',
          detail: 'Graduated with Honors — Focus on Kinetic Typography & Film Direction',
        },
      ],
      skills: [
        {
          category: 'Motion & Film',
          items: [
            'Art Direction',
            'Cinema 4D',
            'After Effects',
            'Camera Choreography',
            'Kinetic Type',
          ],
        },
        {
          category: 'Interactive Web',
          items: [
            'Vue 3',
            'TypeScript',
            'Web Animations API',
            'CSS Architecture',
            'GSAP / Canvas',
          ],
        },
        {
          category: 'Design Systems',
          items: ['Editorial Layout', 'Brand Identity', 'Prototyping', 'Figma', 'Responsive Systems'],
        },
      ],
      awards: [
        { year: '2026', title: 'Site of the Day — Vell Lookbook', issuer: 'Awwwards' },
        { year: '2025', title: 'Motion Craft Distinction — Vasari Archive', issuer: 'FWA' },
        { year: '2024', title: 'Interactive Portfolio Feature', issuer: 'Typewolf & Mindsparkle' },
      ],
    },
    updated_at: new Date().toISOString(),
  };
}

function createDefaultCases(): StoredCase[] {
  return [
    {
      id: 1,
      order: 1,
      title: 'VELL LOOKBOOK',
      client: 'STUDIO VELL',
      category: 'E-COMMERCE',
      year: '2026',
      desc_key: '// vell lookbook',
      description:
        '— a runway lookbook where every look steps forward on scroll and the cart follows along.',
      video_url: '/media/vell-lookbook.mp4',
      external_link: '',
    },
    {
      id: 2,
      order: 2,
      title: 'VASARI SHELF',
      client: 'VASARI ARCHIVE',
      category: 'PORTFOLIO',
      year: '2026',
      desc_key: '// vasari shelf',
      description:
        '— a director’s archive told as a shelf of tapes: pull one out and its story plays.',
      video_url: '/media/vasari-vhs-hero.mp4',
      external_link: '',
    },
    {
      id: 3,
      order: 3,
      title: 'MINA PORTRAIT',
      client: 'MINA 3D',
      category: 'PERSONAL SITE',
      year: '2025',
      desc_key: '// mina portrait',
      description:
        '— a 3D creator’s homepage where the portrait follows your cursor and pulls faces.',
      video_url: '/media/living-portrait-hero.mp4',
      external_link: '',
    },
  ];
}

function formatCase(c: StoredCase) {
  return {
    id: c.id,
    order: c.order,
    title: c.title,
    client: c.client,
    category: c.category,
    year: c.year,
    rows: [c.client, c.category, c.year],
    desc_key: c.desc_key,
    description: c.description,
    video_url: c.video_url,
    external_link: c.external_link,
  };
}

function resolveWritableDir(preferredDir: string, fallbackDir: string): string {
  try {
    fs.mkdirSync(preferredDir, { recursive: true });
    fs.accessSync(preferredDir, fs.constants.W_OK);
    return preferredDir;
  } catch {
    fs.mkdirSync(fallbackDir, { recursive: true });
    return fallbackDir;
  }
}

async function tryImportFromSqlite(sqlitePath: string): Promise<StoreData | null> {
  if (!fs.existsSync(sqlitePath)) return null;
  try {
    // Dynamic import avoids breaking older Node builds without node:sqlite
    const mod = (await import('node:sqlite')) as {
      DatabaseSync?: new (
        location: string,
        opts?: { readOnly?: boolean }
      ) => {
        prepare: (sql: string) => { all: () => Record<string, unknown>[]; get: () => Record<string, unknown> | undefined };
        close: () => void;
      };
    };
    if (!mod?.DatabaseSync) return null;

    const db = new mod.DatabaseSync(sqlitePath, { readOnly: true });
    try {
      const cfgRow = db.prepare('SELECT * FROM cms_siteconfig LIMIT 1').get();
      const caseRows = db
        .prepare('SELECT * FROM cms_portfoliocase ORDER BY "order" ASC, id ASC')
        .all();

      const config = createDefaultConfig();
      if (cfgRow) {
        for (const key of UPDATABLE_CONFIG_FIELDS) {
          if (key in cfgRow && cfgRow[key] !== undefined && cfgRow[key] !== null) {
            const val = cfgRow[key];
            if ((key === 'badge_rows' || key === 'resume') && typeof val === 'string') {
              try {
                config[key] = JSON.parse(val);
              } catch {
                // Keep default if malformed
              }
            } else {
              config[key] = val;
            }
          }
        }
        if (typeof cfgRow.updated_at === 'string') {
          config.updated_at = cfgRow.updated_at;
        }
      }

      const cases: StoredCase[] =
        caseRows.length > 0
          ? caseRows.map((r) => ({
              id: Number(r.id),
              order: Number(r.order ?? 1),
              title: String(r.title ?? ''),
              client: String(r.client ?? ''),
              category: String(r.category ?? ''),
              year: String(r.year ?? '2026'),
              desc_key: String(r.desc_key ?? ''),
              description: String(r.description ?? ''),
              video_url: String(r.video_url ?? '/media/vell-lookbook.mp4'),
              external_link: String(r.external_link ?? ''),
            }))
          : createDefaultCases();

      const maxId = cases.reduce((m, c) => Math.max(m, c.id), 0);
      return {
        config,
        cases,
        tokens: [],
        nextCaseId: maxId + 1,
      };
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

function readRawBody(req: express.Request, maxBytes = 155 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        reject(new Error('文件体积超出限制（最大 150MB）'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', (err) => reject(err));
  });
}

async function readJsonBody(req: express.Request): Promise<Record<string, unknown> | null> {
  const buf = await readRawBody(req, 5 * 1024 * 1024);
  if (buf.length === 0) return {};
  try {
    const parsed = JSON.parse(buf.toString('utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

interface ParsedMultipartFile {
  filename: string;
  contentType: string;
  data: Buffer;
}

function parseMultipartFormData(
  body: Buffer,
  contentTypeHeader: string
): { fields: Record<string, string>; file: ParsedMultipartFile | null } {
  const boundaryMatch = contentTypeHeader.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!boundaryMatch) {
    return { fields: {}, file: null };
  }
  const boundary = boundaryMatch[1] || boundaryMatch[2];
  const delimiter = Buffer.from(`--${boundary}`);
  const headerSep = Buffer.from('\r\n\r\n');

  const fields: Record<string, string> = {};
  let file: ParsedMultipartFile | null = null;

  let pos = body.indexOf(delimiter);
  while (pos !== -1) {
    pos += delimiter.length;
    if (body.subarray(pos, pos + 2).toString('utf8') === '--') {
      break;
    }
    if (body.subarray(pos, pos + 2).toString('utf8') === '\r\n') {
      pos += 2;
    }

    const nextPos = body.indexOf(delimiter, pos);
    if (nextPos === -1) break;

    const part = body.subarray(pos, nextPos);
    const sepIdx = part.indexOf(headerSep);
    if (sepIdx !== -1) {
      const headerText = part.subarray(0, sepIdx).toString('utf8');
      // Trim trailing CRLF before next boundary
      let payload = part.subarray(sepIdx + 4);
      if (payload.length >= 2 && payload[payload.length - 2] === 13 && payload[payload.length - 1] === 10) {
        payload = payload.subarray(0, payload.length - 2);
      }

      const nameMatch = headerText.match(/name="([^"]+)"/i);
      const filenameMatch = headerText.match(/filename="([^"]*)"/i);
      const ctMatch = headerText.match(/content-type:\s*([^\r\n]+)/i);
      const fieldName = nameMatch ? nameMatch[1] : '';

      if (filenameMatch && fieldName === 'file') {
        file = {
          filename: filenameMatch[1],
          contentType: ctMatch ? ctMatch[1].trim() : 'application/octet-stream',
          data: payload,
        };
      } else if (fieldName) {
        fields[fieldName] = payload.toString('utf8');
      }
    }

    pos = nextPos;
  }

  return { fields, file };
}

export function createNodeFallbackHandler(backendDir: string) {
  const storeDir = resolveWritableDir(backendDir, '/tmp/hrw_cv_data');
  const storePath = path.join(storeDir, 'cms_store.json');
  const uploadsDir = resolveWritableDir(
    path.join(backendDir, 'uploads'),
    '/tmp/hrw_cv_uploads'
  );
  const sqlitePath = path.join(backendDir, 'db.sqlite3');

  const adminUser = process.env.ADMIN_USERNAME || 'admin';
  const adminPass = process.env.ADMIN_PASSWORD || '123456';

  let store: StoreData | null = null;
  let loadPromise: Promise<StoreData> | null = null;

  function persist(data: StoreData) {
    try {
      fs.writeFileSync(storePath, JSON.stringify(data, null, 2), 'utf8');
    } catch {
      // Fallback to /tmp if storeDir became read-only
      try {
        fs.writeFileSync('/tmp/hrw_cv_cms_store.json', JSON.stringify(data, null, 2), 'utf8');
      } catch {
        // Ignore write errors; keep in-memory state intact
      }
    }
  }

  async function getStore(): Promise<StoreData> {
    if (store) return store;
    if (!loadPromise) {
      loadPromise = (async () => {
        for (const candidate of [storePath, '/tmp/hrw_cv_cms_store.json']) {
          if (fs.existsSync(candidate)) {
            try {
              const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as StoreData;
              if (parsed && parsed.config && Array.isArray(parsed.cases)) {
                store = parsed;
                return store;
              }
            } catch {
              // Try next source
            }
          }
        }

        const imported = await tryImportFromSqlite(sqlitePath);
        if (imported) {
          store = imported;
          persist(store);
          return store;
        }

        store = {
          config: createDefaultConfig(),
          cases: createDefaultCases(),
          tokens: [],
          nextCaseId: 4,
        };
        persist(store);
        return store;
      })();
    }
    return loadPromise;
  }

  function buildPayload(data: StoreData) {
    const sorted = [...data.cases].sort((a, b) => a.order - b.order || a.id - b.id);
    return {
      config: data.config,
      cases: sorted.map(formatCase),
    };
  }

  function getBearerToken(req: express.Request): string {
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Bearer ')) {
      return auth.slice(7).trim();
    }
    return '';
  }

  function isAuthed(req: express.Request, data: StoreData): boolean {
    const token = getBearerToken(req);
    return Boolean(token && data.tokens.includes(token));
  }

  function serveUploadFile(req: express.Request, res: express.Response, relPath: string) {
    const cleanRel = decodeURIComponent(relPath).replace(/^\/+/, '');
    const candidateDirs = [uploadsDir, path.join(backendDir, 'uploads'), '/tmp/hrw_cv_uploads'];
    let targetFile = '';

    for (const dir of candidateDirs) {
      const resolvedBase = path.resolve(dir);
      const candidate = path.resolve(resolvedBase, cleanRel);
      if (candidate.startsWith(resolvedBase) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        targetFile = candidate;
        break;
      }
    }

    if (!targetFile) {
      res.status(404).json({ error: '文件不存在' });
      return;
    }

    const stat = fs.statSync(targetFile);
    const fileSize = stat.size;
    const ext = path.extname(targetFile).toLowerCase();
    const contentType = MIME_MAP[ext] || 'application/octet-stream';
    const rangeHeader = req.headers.range;

    if (rangeHeader) {
      const m = rangeHeader.match(/bytes=(\d+)-(\d*)/);
      if (m) {
        const start = Number(m[1]);
        const end = Math.min(m[2] ? Number(m[2]) : fileSize - 1, fileSize - 1);
        if (start > end || start >= fileSize) {
          res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
          return;
        }
        const length = end - start + 1;
        res.writeHead(206, {
          'Content-Type': contentType,
          'Content-Length': String(length),
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'public, max-age=3600',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(targetFile, { start, end }).pipe(res);
        return;
      }
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': String(fileSize),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(targetFile).pipe(res);
  }

  return async function handleNodeFallback(req: express.Request, res: express.Response) {
    try {
      const urlObj = new URL(req.originalUrl, 'http://127.0.0.1');
      const pathname = urlObj.pathname;

      if (pathname.startsWith('/uploads/')) {
        serveUploadFile(req, res, pathname.slice('/uploads/'.length));
        return;
      }

      const normPath = pathname.endsWith('/') ? pathname : `${pathname}/`;
      const data = await getStore();

      if (normPath === '/api/health/' && req.method === 'GET') {
        res.json({ status: 'ok', framework: 'node-fallback' });
        return;
      }

      if (normPath === '/api/content/' && req.method === 'GET') {
        res.json(buildPayload(data));
        return;
      }

      if (normPath === '/api/auth/login/' && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (!body) {
          res.status(400).json({ error: '请求体格式错误' });
          return;
        }
        const username = String(body.username ?? '').trim();
        const password = String(body.password ?? '');
        if (username !== adminUser || password !== adminPass) {
          res.status(401).json({ error: '账号或密码错误' });
          return;
        }
        const token = crypto.randomBytes(32).toString('hex');
        data.tokens.push(token);
        if (data.tokens.length > 30) {
          data.tokens = data.tokens.slice(-30);
        }
        persist(data);
        res.json({
          token,
          user: { username: adminUser, is_superuser: true },
        });
        return;
      }

      if (normPath === '/api/auth/logout/' && req.method === 'POST') {
        const token = getBearerToken(req);
        if (token) {
          data.tokens = data.tokens.filter((t) => t !== token);
          persist(data);
        }
        res.json({ ok: true });
        return;
      }

      if (normPath === '/api/auth/me/' && req.method === 'GET') {
        if (!isAuthed(req, data)) {
          res.status(401).json({ authenticated: false });
          return;
        }
        res.json({
          authenticated: true,
          user: { username: adminUser, is_superuser: true },
        });
        return;
      }

      // All /api/admin/* endpoints require auth
      if (normPath.startsWith('/api/admin/')) {
        if (!isAuthed(req, data)) {
          res.status(401).json({ error: '未授权访问，请先登录后台。' });
          return;
        }

        if (normPath === '/api/admin/config/' && (req.method === 'PUT' || req.method === 'PATCH')) {
          const body = await readJsonBody(req);
          if (!body) {
            res.status(400).json({ error: '请求体格式错误' });
            return;
          }
          for (const [key, val] of Object.entries(body)) {
            if (UPDATABLE_CONFIG_FIELDS.has(key)) {
              data.config[key] = val;
            }
          }
          data.config.updated_at = new Date().toISOString();
          persist(data);
          res.json(buildPayload(data));
          return;
        }

        if (normPath === '/api/admin/cases/' && req.method === 'GET') {
          res.json({ cases: buildPayload(data).cases });
          return;
        }

        if (normPath === '/api/admin/cases/' && req.method === 'POST') {
          const body = await readJsonBody(req);
          if (!body) {
            res.status(400).json({ error: '请求体格式错误' });
            return;
          }
          const title = String(body.title ?? '').trim();
          if (!title) {
            res.status(400).json({ error: '作品标题不能为空' });
            return;
          }
          const maxOrder = data.cases.reduce((m, c) => Math.max(m, c.order), 0);
          const item: StoredCase = {
            id: data.nextCaseId++,
            order: Number(body.order) || maxOrder + 1,
            title,
            client: String(body.client ?? '').trim(),
            category: String(body.category ?? '').trim(),
            year: String(body.year ?? '2026').trim(),
            desc_key: String(body.desc_key ?? `// ${title.toLowerCase()}`).trim(),
            description: String(body.description ?? '').trim(),
            video_url: String(body.video_url ?? '/media/vell-lookbook.mp4').trim(),
            external_link: String(body.external_link ?? '').trim(),
          };
          data.cases.push(item);
          persist(data);
          res.status(201).json({ case: formatCase(item), ...buildPayload(data) });
          return;
        }

        if (normPath === '/api/admin/cases/reorder/' && req.method === 'POST') {
          const body = await readJsonBody(req);
          if (!body || !Array.isArray(body.ids)) {
            res.status(400).json({ error: '需要传入 ids 数组' });
            return;
          }
          const ids = body.ids.map((v) => Number(v));
          ids.forEach((cid, idx) => {
            const found = data.cases.find((c) => c.id === cid);
            if (found) found.order = idx + 1;
          });
          persist(data);
          res.json(buildPayload(data));
          return;
        }

        const caseMatch = normPath.match(/^\/api\/admin\/cases\/(\d+)\/$/);
        if (caseMatch) {
          const caseId = Number(caseMatch[1]);
          const idx = data.cases.findIndex((c) => c.id === caseId);
          if (idx === -1) {
            res.status(404).json({ error: '作品不存在' });
            return;
          }

          if (req.method === 'DELETE') {
            if (data.cases.length <= 1) {
              res.status(400).json({ error: '至少需要保留 1 个作品集展示项' });
              return;
            }
            data.cases.splice(idx, 1);
            persist(data);
            res.json(buildPayload(data));
            return;
          }

          if (req.method === 'PUT' || req.method === 'PATCH') {
            const body = await readJsonBody(req);
            if (!body) {
              res.status(400).json({ error: '请求体格式错误' });
              return;
            }
            const item = data.cases[idx];
            const strFields = [
              'title',
              'client',
              'category',
              'year',
              'desc_key',
              'description',
              'video_url',
              'external_link',
            ] as const;
            for (const f of strFields) {
              if (f in body) {
                item[f] = String(body[f] ?? '').trim();
              }
            }
            if ('order' in body) {
              item.order = Number(body.order) || item.order;
            }
            persist(data);
            res.json({ case: formatCase(item), ...buildPayload(data) });
            return;
          }
        }

        if (normPath === '/api/admin/upload/' && req.method === 'POST') {
          const ct = String(req.headers['content-type'] || '');
          const raw = await readRawBody(req);
          const { fields, file } = parseMultipartFormData(raw, ct);
          if (!file || !file.filename) {
            res.status(400).json({ error: '未接收到上传文件' });
            return;
          }
          const ext = path.extname(file.filename).toLowerCase();
          if (!ALLOWED_EXTENSIONS.has(ext)) {
            res.status(400).json({ error: `不支持的文件格式: ${ext}` });
            return;
          }
          const category =
            String(fields.category || 'asset')
              .toLowerCase()
              .replace(/[^a-z0-9_-]+/g, '') || 'asset';
          const filename = `${category}_${crypto.randomBytes(6).toString('hex')}${ext}`;
          fs.mkdirSync(uploadsDir, { recursive: true });
          fs.writeFileSync(path.join(uploadsDir, filename), file.data);

          res.status(201).json({
            url: `/uploads/${filename}`,
            filename,
            size: file.data.length,
            content_type: file.contentType || MIME_MAP[ext] || 'application/octet-stream',
          });
          return;
        }

        if (normPath === '/api/admin/reset/' && req.method === 'POST') {
          data.config = createDefaultConfig();
          data.cases = createDefaultCases();
          data.nextCaseId = 4;
          persist(data);
          res.json(buildPayload(data));
          return;
        }
      }

      res.status(404).json({ error: '接口不存在' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '服务处理失败';
      if (!res.headersSent) {
        res.status(500).json({ error: msg });
      }
    }
  };
}
