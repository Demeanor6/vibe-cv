# Firestore Security Specification

## 1. Data Invariants
1. **Default-Deny Safety Net**: Every unspecified path in `/databases/{database}/documents` is strictly denied for both read and write.
2. **Public Portfolio Read / Admin-Only Write**:
   - Public visitors may `get` `/site_config/main` (strictly `configId == 'main'`, no `list` access) and read published `/portfolio_cases/{caseId}` where `resource.data.isPublished == true`.
   - Only verified administrators (`isAdmin()`, requiring `request.auth != null`, `request.auth.token.email_verified == true`, and either the bootstrapped owner email `huangpridebox@gmail.com` or an existing `/admins/{uid}` document) may create, update, or delete `site_config` or `portfolio_cases`.
3. **Admin Collection Protection**:
   - `/admins/{adminId}` is readable only by the matching authenticated user (`request.auth.uid == adminId`) or the bootstrapped super-admin.
   - Only the bootstrapped super-admin (`huangpridebox@gmail.com` with `email_verified == true`) may create, update, or delete `/admins/{adminId}` records, preventing self-assigned privilege escalation.
4. **Strict Schema, Size Bounds & Temporal Integrity**:
   - Every document ID is guarded by `isValidId()` (`^[a-zA-Z0-9_-]+$`, `<= 128` chars) on single-document operations.
   - Every string field has an explicit `.size()` upper bound matching `firebase-blueprint.json`.
   - Every array field has an explicit `.size() <= MAX` bound and element-type check when non-empty.
   - All `updatedAt` and `createdAt` timestamps must equal `request.time`; `createdAt` is immutable on update.
   - No shadow/ghost keys are allowed on create (`keys().hasOnly(...)`) or update (`affectedKeys().hasOnly(...)`).

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated SiteConfig Overwrite**: Anonymous client writes to `/site_config/main`.
2. **Non-Admin Authenticated Write**: Signed-in non-admin user attempts to update `/site_config/main` or `/portfolio_cases/case_1`.
3. **Unverified Admin Email Spoof**: Request with `email: 'huangpridebox@gmail.com'` and `email_verified: false` tries to write `/site_config/main`.
4. **Self-Assigned Admin Escalation**: Regular authenticated user attempts to create `/admins/{theirUid}` with `{ role: 'admin' }`.
5. **Shadow / Ghost Field Injection (SiteConfig)**: Admin writes `/site_config/main` with an extra undeclared key `isSuperRoot: true`.
6. **Shadow / Ghost Field Injection (PortfolioCase)**: Admin creates `/portfolio_cases/case_99` with an extra undeclared key `secretFlag: true`.
7. **Resource / ID Poisoning**: Admin attempts to create `/portfolio_cases/invalid$id!with/junk` or an ID > 128 chars.
8. **Value Poisoning (Oversized String)**: Admin attempts to set `wordmark` to a 500-char string (limit 80) or `description` to a 5,000-char string (limit 600).
9. **Array Bomb Attack**: Admin attempts to write `badge_rows` with 50 items (limit 10) or `resume.experience` with 50 items (limit 20).
10. **Forged Timestamp Attack**: Admin writes `updatedAt` using a client-generated timestamp instead of `request.time`.
11. **Unpublished Case Scraping (Query Trust Test)**: Public unauthenticated client issues a `list` query on `/portfolio_cases` without `where('isPublished', '==', true)` or tries to `get` an unpublished case (`isPublished: false`).
12. **Blanket Collection Enumeration**: Public client attempts `list` on `/site_config` or `/admins`, or `get` on `/site_config/other_doc`.
