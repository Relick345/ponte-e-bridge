import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  AdeCredentialsPlain,
  CloudAuditSummary,
  ControlMode,
  UserSettingsState,
} from '../types/invoice';
import { decryptAdeCredentials, encryptAdeCredentials } from '../utils/cryptoVault';
import {
  LearnedAppProfile,
  LearnedUiItem,
  sanitizeMemoryDocId,
} from './uiLearningMemory';

export const DEFAULT_USER_SETTINGS: UserSettingsState = {
  theme: 'light',
  layoutMode: 'studio',
  requireSaveConfirm: true,
  controlMode: 'hybrid_tab',
  rdpSpeed: 'normal',
  voiceEnabled: true,
  voiceName: 'Kore',
  pttShortcut: 'Ctrl+Space',
  blueBorderEnabled: true,
  activeDittaId: 'ditta_studio_1',
};

function sanitizeSettings(raw: Partial<UserSettingsState>): UserSettingsState {
  return {
    theme: raw.theme === 'dark' ? 'dark' : 'light',
    layoutMode:
      raw.layoutMode === 'sidebar_compact' || raw.layoutMode === 'doc_verify'
        ? raw.layoutMode
        : 'studio',
    requireSaveConfirm:
      typeof raw.requireSaveConfirm === 'boolean' ? raw.requireSaveConfirm : true,
    controlMode:
      raw.controlMode === 'keyboard_tab' || raw.controlMode === 'mouse_vision'
        ? raw.controlMode
        : 'hybrid_tab',
    rdpSpeed: raw.rdpSpeed === 'safe' || raw.rdpSpeed === 'fast' ? raw.rdpSpeed : 'normal',
    voiceEnabled: typeof raw.voiceEnabled === 'boolean' ? raw.voiceEnabled : true,
    voiceName:
      raw.voiceName === 'Aoede' || raw.voiceName === 'Zephyr' || raw.voiceName === 'Puck'
        ? raw.voiceName
        : 'Kore',
    pttShortcut:
      raw.pttShortcut === 'Alt+V' || raw.pttShortcut === 'F9' ? raw.pttShortcut : 'Ctrl+Space',
    blueBorderEnabled:
      typeof raw.blueBorderEnabled === 'boolean' ? raw.blueBorderEnabled : true,
    activeDittaId: (raw.activeDittaId || 'ditta_studio_1').slice(0, 80),
  };
}

export async function ensureUserProfileDoc(user: User): Promise<void> {
  const userRef = doc(db, 'users', user.uid);
  const path = `users/${user.uid}`;
  const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        ownerId: user.uid,
        email: (user.email || 'utente@studio.it').slice(0, 200),
        displayName: (user.displayName || user.email?.split('@')[0] || 'Commercialista').slice(0, 120),
        hasPasswordProvider,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data();
      if (existing.hasPasswordProvider !== hasPasswordProvider) {
        await updateDoc(userRef, {
          hasPasswordProvider,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadUserSettings(user: User): Promise<UserSettingsState> {
  const settingsRef = doc(db, 'users', user.uid, 'settings', 'main');
  const path = `users/${user.uid}/settings/main`;

  try {
    const snap = await getDoc(settingsRef);
    if (!snap.exists()) {
      const defaults = DEFAULT_USER_SETTINGS;
      await setDoc(settingsRef, {
        ownerId: user.uid,
        ...defaults,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return defaults;
    }
    return sanitizeSettings(snap.data() as Partial<UserSettingsState>);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserSettings(
  user: User,
  settings: UserSettingsState
): Promise<void> {
  const clean = sanitizeSettings(settings);
  const settingsRef = doc(db, 'users', user.uid, 'settings', 'main');
  const path = `users/${user.uid}/settings/main`;

  try {
    const snap = await getDoc(settingsRef);
    if (!snap.exists()) {
      await setDoc(settingsRef, {
        ownerId: user.uid,
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(settingsRef, {
        ...clean,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadAdeVault(
  user: User
): Promise<{ credentials: AdeCredentialsPlain | null; hint: string; configured: boolean }> {
  const vaultRef = doc(db, 'users', user.uid, 'vault', 'ade');
  const path = `users/${user.uid}/vault/ade`;

  try {
    const snap = await getDoc(vaultRef);
    if (!snap.exists()) {
      return { credentials: null, hint: '', configured: false };
    }
    const data = snap.data();
    const decrypted = await decryptAdeCredentials(
      user.uid,
      String(data.encryptedPayload || ''),
      String(data.iv || ''),
      String(data.salt || '')
    );
    return {
      credentials: decrypted,
      hint: String(data.codiceFiscaleHint || ''),
      configured: Boolean(data.configured && decrypted),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveAdeVault(
  user: User,
  creds: AdeCredentialsPlain
): Promise<{ hint: string }> {
  const vaultRef = doc(db, 'users', user.uid, 'vault', 'ade');
  const path = `users/${user.uid}/vault/ade`;

  const encrypted = await encryptAdeCredentials(user.uid, creds);
  const configured = Boolean(creds.codiceUtente.trim() && creds.password.trim());

  try {
    const snap = await getDoc(vaultRef);
    if (!snap.exists()) {
      await setDoc(vaultRef, {
        ownerId: user.uid,
        authMethod: creds.authMethod,
        codiceFiscaleHint: encrypted.codiceFiscaleHint,
        encryptedPayload: encrypted.encryptedPayload,
        iv: encrypted.iv,
        salt: encrypted.salt,
        configured,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(vaultRef, {
        authMethod: creds.authMethod,
        codiceFiscaleHint: encrypted.codiceFiscaleHint,
        encryptedPayload: encrypted.encryptedPayload,
        iv: encrypted.iv,
        salt: encrypted.salt,
        configured,
        updatedAt: serverTimestamp(),
      });
    }
    return { hint: encrypted.codiceFiscaleHint };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteAdeVault(user: User): Promise<void> {
  const vaultRef = doc(db, 'users', user.uid, 'vault', 'ade');
  const path = `users/${user.uid}/vault/ade`;
  try {
    await deleteDoc(vaultRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadCloudAudits(user: User): Promise<CloudAuditSummary[]> {
  const auditsPath = `users/${user.uid}/audits`;
  try {
    const q = query(
      collection(db, 'users', user.uid, 'audits'),
      where('ownerId', '==', user.uid),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const ts = data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : new Date().toISOString();
      return {
        id: d.id,
        dittaName: String(data.dittaName || ''),
        invoiceNumber: String(data.invoiceNumber || ''),
        supplierName: String(data.supplierName || ''),
        status: (data.status as CloudAuditSummary['status']) || 'match',
        summary: String(data.summary || ''),
        diffCount: Number(data.diffCount || 0),
        savedInEBridge: Boolean(data.savedInEBridge),
        saveModeUsed: data.saveModeUsed === 'auto_save' ? 'auto_save' : 'confirm_first',
        controlModeUsed: (data.controlModeUsed as ControlMode) || 'hybrid_tab',
        createdAtIso: ts,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, auditsPath);
  }
}

export async function saveCloudAudit(
  user: User,
  audit: Omit<CloudAuditSummary, 'id' | 'createdAtIso'>
): Promise<CloudAuditSummary | null> {
  const auditId = `aud_${Date.now()}`;
  const auditRef = doc(db, 'users', user.uid, 'audits', auditId);
  const path = `users/${user.uid}/audits/${auditId}`;

  try {
    await setDoc(auditRef, {
      ownerId: user.uid,
      dittaName: (audit.dittaName || 'Studio').slice(0, 160),
      invoiceNumber: (audit.invoiceNumber || 'N.D.').slice(0, 64),
      supplierName: (audit.supplierName || 'Controparte').slice(0, 160),
      status: audit.status,
      summary: (audit.summary || 'Verifica completata').slice(0, 600),
      diffCount: Math.max(0, Math.min(100, Math.round(audit.diffCount))),
      savedInEBridge: Boolean(audit.savedInEBridge),
      saveModeUsed: audit.saveModeUsed,
      controlModeUsed: audit.controlModeUsed,
      createdAt: serverTimestamp(),
    });
    return {
      ...audit,
      id: auditId,
      createdAtIso: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

const VALID_MEMORY_CATEGORIES = new Set([
  'ade',
  'ebridge',
  'browser',
  'google',
  'windows',
  'office',
  'other',
]);

function sanitizeUiMemoryItemsForCloud(items: LearnedUiItem[]): Array<Record<string, unknown>> {
  return items.slice(0, 35).map((it) => ({
    id: String(it.id || '').slice(0, 80),
    label: String(it.label || '').slice(0, 96),
    kind: String(it.kind || 'button').slice(0, 24),
    ...(typeof it.x === 'number' ? { x: Math.max(0, Math.min(1000, Math.round(it.x))) } : {}),
    ...(typeof it.y === 'number' ? { y: Math.max(0, Math.min(1000, Math.round(it.y))) } : {}),
    ...(typeof it.relX === 'number'
      ? { relX: Math.max(0, Math.min(1000, Math.round(it.relX))) }
      : {}),
    ...(typeof it.relY === 'number'
      ? { relY: Math.max(0, Math.min(1000, Math.round(it.relY))) }
      : {}),
    note: String(it.note || '').slice(0, 180),
    hits: Math.max(0, Math.min(10000, Math.round(Number(it.hits || 0)))),
    misses: Math.max(0, Math.min(100, Math.round(Number(it.misses || 0)))),
    confidence: Math.max(10, Math.min(99, Math.round(Number(it.confidence || 70)))),
    source: String(it.source || 'auto_action').slice(0, 24),
    updatedAt: String(it.updatedAt || new Date().toISOString()).slice(0, 40),
  }));
}

export async function loadCloudUiMemory(user: User): Promise<LearnedAppProfile[]> {
  const memPath = `users/${user.uid}/uiMemory`;
  try {
    const q = query(
      collection(db, 'users', user.uid, 'uiMemory'),
      where('ownerId', '==', user.uid),
      limit(36)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const ts = data.updatedAt?.toDate
        ? data.updatedAt.toDate().toISOString()
        : new Date().toISOString();
      const rawItems = Array.isArray(data.items) ? (data.items as LearnedUiItem[]) : [];
      const cat = VALID_MEMORY_CATEGORIES.has(String(data.category))
        ? (String(data.category) as LearnedAppProfile['category'])
        : 'other';
      return {
        appKey: String(data.appKey || d.id),
        displayName: String(data.displayName || d.id),
        category: cat,
        items: rawItems.slice(0, 35),
        updatedAt: ts,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, memPath);
  }
}

export async function saveCloudUiMemoryProfile(
  user: User,
  profile: LearnedAppProfile
): Promise<void> {
  const docId = sanitizeMemoryDocId(profile.appKey);
  const memRef = doc(db, 'users', user.uid, 'uiMemory', docId);
  const path = `users/${user.uid}/uiMemory/${docId}`;

  const cleanItems = sanitizeUiMemoryItemsForCloud(profile.items);
  const totalHits = Math.min(
    100000,
    profile.items.reduce((acc, it) => acc + Math.max(0, Math.round(Number(it.hits || 0))), 0)
  );
  const category = VALID_MEMORY_CATEGORIES.has(profile.category) ? profile.category : 'other';
  const displayName = (profile.displayName || docId).slice(0, 120);

  try {
    const snap = await getDoc(memRef);
    if (!snap.exists()) {
      await setDoc(memRef, {
        ownerId: user.uid,
        appKey: docId,
        displayName,
        category,
        items: cleanItems,
        itemCount: cleanItems.length,
        totalHits,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(memRef, {
        displayName,
        category,
        items: cleanItems,
        itemCount: cleanItems.length,
        totalHits,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCloudUiMemoryProfile(user: User, appKey: string): Promise<void> {
  const docId = sanitizeMemoryDocId(appKey);
  const memRef = doc(db, 'users', user.uid, 'uiMemory', docId);
  const path = `users/${user.uid}/uiMemory/${docId}`;
  try {
    await deleteDoc(memRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
