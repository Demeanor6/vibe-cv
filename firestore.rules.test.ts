/**
 * Security Rules Verification Spec for the "Dirty Dozen" Payloads.
 * Intended for execution with @firebase/rules-unit-testing against Firestore Emulator.
 */
import fs from 'node:fs';
import path from 'node:path';

export interface DirtyDozenCase {
  id: number;
  name: string;
  actor: 'anonymous' | 'nonAdmin' | 'unverifiedAdmin' | 'admin';
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  targetPath: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated SiteConfig Overwrite',
    actor: 'anonymous',
    operation: 'update',
    targetPath: 'site_config/main',
    payload: { wordmark: 'HACKED' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Non-Admin Authenticated Write to PortfolioCase',
    actor: 'nonAdmin',
    operation: 'update',
    targetPath: 'portfolio_cases/case_1',
    payload: { title: 'DEFACED' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Unverified Admin Email Spoof',
    actor: 'unverifiedAdmin',
    operation: 'update',
    targetPath: 'site_config/main',
    payload: { wordmark: 'SPOOFED' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Self-Assigned Admin Privilege Escalation',
    actor: 'nonAdmin',
    operation: 'create',
    targetPath: 'admins/attacker_uid',
    payload: { email: 'attacker@example.com', role: 'admin', createdAt: 'SERVER_TIMESTAMP' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Shadow Field Injection on SiteConfig',
    actor: 'admin',
    operation: 'update',
    targetPath: 'site_config/main',
    payload: { wordmark: 'HALDOREN', ghostField: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Shadow Field Injection on PortfolioCase',
    actor: 'admin',
    operation: 'create',
    targetPath: 'portfolio_cases/case_99',
    payload: {
      id: 99,
      order: 99,
      title: 'OK',
      client: 'C',
      category: 'CAT',
      year: '2026',
      desc_key: '// ok',
      description: 'desc',
      video_url: '/media/vell-lookbook.mp4',
      external_link: '',
      isPublished: true,
      updatedAt: 'SERVER_TIMESTAMP',
      secretFlag: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Document ID Poisoning',
    actor: 'admin',
    operation: 'create',
    targetPath: 'portfolio_cases/bad$id!payload',
    payload: { title: 'BAD' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Oversized String Value Poisoning',
    actor: 'admin',
    operation: 'update',
    targetPath: 'site_config/main',
    payload: { wordmark: 'X'.repeat(500) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Array Bomb on badge_rows',
    actor: 'admin',
    operation: 'update',
    targetPath: 'site_config/main',
    payload: {
      badge_rows: Array.from({ length: 50 }, (_, i) => ({ label: `K${i}`, value: `V${i}` })),
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Forged Client Timestamp',
    actor: 'admin',
    operation: 'update',
    targetPath: 'portfolio_cases/case_1',
    payload: { title: 'FORGED', updatedAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Unpublished Case Read by Public Visitor',
    actor: 'anonymous',
    operation: 'get',
    targetPath: 'portfolio_cases/draft_case',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Blanket Enumeration on site_config or admins',
    actor: 'anonymous',
    operation: 'list',
    targetPath: 'site_config',
    expected: 'PERMISSION_DENIED',
  },
];

export function verifyRulesFileExists(): boolean {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  if (!fs.existsSync(rulesPath)) return false;
  const content = fs.readFileSync(rulesPath, 'utf8');
  return (
    content.includes("rules_version = '2';") &&
    content.includes('match /{document=**}') &&
    content.includes('email_verified == true') &&
    content.includes('isValidSiteConfig') &&
    content.includes('isValidPortfolioCase')
  );
}
