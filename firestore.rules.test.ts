// Security Rules Verification Specification (Phase 0 TDD)
// Defines the 12 adversarial payloads validated against firestore.rules.

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated vault read',
    operation: 'get',
    path: '/users/userA/vault/ade',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-user vault read',
    operation: 'get',
    path: '/users/userA/vault/ade',
    auth: { uid: 'userB', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Unverified email settings write',
    operation: 'create',
    path: '/users/userA/settings/main',
    auth: { uid: 'userA', email_verified: false },
    payload: { ownerId: 'userA', theme: 'dark' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Identity spoofing via ownerId mismatch',
    operation: 'create',
    path: '/users/userA/settings/main',
    auth: { uid: 'userA', email_verified: true },
    payload: { ownerId: 'userB', theme: 'dark' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Shadow field injection (isAdmin)',
    operation: 'create',
    path: '/users/userA',
    auth: { uid: 'userA', email_verified: true },
    payload: { ownerId: 'userA', email: 'a@b.it', displayName: 'A', hasPasswordProvider: false, isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Document ID poisoning',
    operation: 'create',
    path: '/users/userA/audits/' + 'a'.repeat(160),
    auth: { uid: 'userA', email_verified: true },
    payload: { ownerId: 'userA' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Oversized encryptedPayload (> 4096 chars)',
    operation: 'create',
    path: '/users/userA/vault/ade',
    auth: { uid: 'userA', email_verified: true },
    payload: { ownerId: 'userA', encryptedPayload: 'x'.repeat(5000) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Invalid controlMode enum',
    operation: 'update',
    path: '/users/userA/settings/main',
    auth: { uid: 'userA', email_verified: true },
    payload: { controlMode: 'arbitrary_exec' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Client-spoofed createdAt timestamp',
    operation: 'create',
    path: '/users/userA/audits/audit_1',
    auth: { uid: 'userA', email_verified: true },
    payload: { ownerId: 'userA', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Immutable ownerId mutation on update',
    operation: 'update',
    path: '/users/userA/settings/main',
    auth: { uid: 'userA', email_verified: true },
    payload: { ownerId: 'userB' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Orphan subcollection write without parent user doc',
    operation: 'create',
    path: '/users/ghostUser/vault/ade',
    auth: { uid: 'ghostUser', email_verified: true },
    payload: { ownerId: 'ghostUser' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Cross-user list scraping on audits',
    operation: 'list',
    path: '/users/userA/audits',
    auth: { uid: 'userB', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 13,
    name: 'Oversized uiMemory items array (> 35)',
    operation: 'create',
    path: '/users/userA/uiMemory/web_agenzia_entrate',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      ownerId: 'userA',
      appKey: 'web_agenzia_entrate',
      displayName: 'AdE',
      category: 'ade',
      items: Array.from({ length: 40 }, (_, i) => ({ id: `i${i}`, label: 'btn' })),
      itemCount: 40,
      totalHits: 1,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 14,
    name: 'Cross-user list scraping on uiMemory',
    operation: 'list',
    path: '/users/userA/uiMemory',
    auth: { uid: 'userB', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
];
