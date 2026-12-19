# Security Specification — Ponte e-Bridge AI Firestore Rules

## 1. Data Invariants
1. Every document lives under `/users/{userId}` and is strictly private to `request.auth.uid == userId` with `request.auth.token.email_verified == true`.
2. Subcollections (`settings`, `vault`, `ditte`, `audits`, `uiMemory`) enforce the Master Gate pattern by verifying the parent `/users/{userId}` document exists and belongs to `request.auth.uid`.
3. `ownerId` and `createdAt` are immutable after creation (`incoming().ownerId == existing().ownerId`, `incoming().createdAt == existing().createdAt`).
4. Timestamps (`createdAt`, `updatedAt`) MUST equal `request.time` on creation/update (never trusting client clocks).
5. All string fields enforce explicit `.size()` bounds and enum allowlists matching `firebase-blueprint.json`; `uiMemory.items` strictly bounds list length (`<= 35`) and checks first-element map type.
6. No ghost/shadow fields are allowed (`keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update).
7. `audits` records are append-only/deletable by owner (no post-hoc tampering of finalized audit status/diffCount).

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated Read**: Read `/users/uidA/vault/ade` with `auth == null`.
2. **Cross-User Vault Theft**: User B (`uidB`) reads `/users/uidA/vault/ade`.
3. **Unverified Email Write**: User with `email_verified: false` attempts to write `/users/uidA/settings/main`.
4. **Identity Spoofing on Create**: User A attempts to create `/users/uidA/settings/main` with `ownerId: "uidB"`.
5. **Shadow / Ghost Field Injection**: User A creates `/users/uidA/settings/main` with extra field `isAdmin: true`.
6. **ID Poisoning**: User A writes `/users/uidA/audits/../../evil` or a 200-char doc ID.
7. **Value Poisoning (Oversized Payload)**: User A writes `encryptedPayload` of 10,000 chars (> 4096 limit) or `uiMemory.items` with > 35 entries.
8. **Enum Injection**: User A sets `controlMode: "root_shell"` or `uiMemory.category: "root"`.
9. **Client Timestamp Spoofing**: User A sets `createdAt` to a past timestamp instead of `request.time`.
10. **Immutable Field Mutation**: User A updates `ownerId`, `appKey`, or `createdAt` on `/users/uidA/uiMemory/web_agenzia_entrate`.
11. **Orphan Subcollection Write**: User A creates `/users/uidA/vault/ade` before parent `/users/uidA` exists.
12. **Cross-User List Scraping**: User B calls `list` on `/users/uidA/audits` or `/users/uidA/uiMemory`.
