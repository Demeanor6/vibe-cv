import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  setLogLevel,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const ADMIN_EMAIL = 'huangpridebox@gmail.com';

// Silence noisy @firebase/firestore 10s offline warnings in console when user is offline
// or behind a restricted network; real errors are still surfaced where appropriate.
setLogLevel('error');

function createFirestoreInstance(app: FirebaseApp): Firestore {
  const databaseId = firebaseConfig.firestoreDatabaseId;
  try {
    return initializeFirestore(
      app,
      {
        // Force HTTP long-polling so one-shot getDoc/getDocs calls never hang for 10s
        // on WebChannel streams behind proxies, VPNs, or restrictive firewalls.
        experimentalForceLongPolling: true,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      databaseId
    );
  } catch {
    try {
      return initializeFirestore(
        app,
        {
          experimentalForceLongPolling: true,
          localCache: memoryLocalCache(),
        },
        databaseId
      );
    } catch {
      return getFirestore(app, databaseId);
    }
  }
}

// Dedicated unauthenticated Firebase app for public read-only content (site_config, portfolio_cases, media_assets).
// Because Firebase Auth is NEVER initialized on this app, public reads never depend on
// securetoken.googleapis.com/v1/token and cannot fail when an admin session expires or idles.
const publicApp = initializeApp(firebaseConfig, 'public-reader');
export const publicDb = createFirestoreInstance(publicApp);

// Lazily initialized authenticated app for admin-only operations (/admin).
// Avoiding eager getAuth() on public visits prevents background token-refresh timers
// from hitting securetoken.googleapis.com/v1/token while the page sits idle.
let adminApp: FirebaseApp | null = null;
let adminDbInstance: Firestore | null = null;
let adminAuthInstance: Auth | null = null;

function getAdminApp(): FirebaseApp {
  if (!adminApp) {
    adminApp = initializeApp(firebaseConfig);
  }
  return adminApp;
}

export function getAdminDb(): Firestore {
  if (!adminDbInstance) {
    adminDbInstance = createFirestoreInstance(getAdminApp());
  }
  return adminDbInstance;
}

export function getAdminAuth(): Auth {
  if (!adminAuthInstance) {
    adminAuthInstance = getAuth(getAdminApp());
  }
  return adminAuthInstance;
}

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function isOfflineFirestoreError(error: unknown): boolean {
  if (!error) return false;
  const code = typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code) : '';
  const msg = error instanceof Error ? error.message : String(error);
  return (
    code === 'unavailable' ||
    code === 'failed-precondition' ||
    msg.includes('client is offline') ||
    msg.includes('Could not reach Cloud Firestore backend') ||
    msg.includes('Failed to get document from cache') ||
    msg.includes('network')
  );
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = adminAuthInstance?.currentUser ?? null;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function waitForAuthReady(timeoutMs = 5000): Promise<User | null> {
  const auth = getAdminAuth();
  if (auth.currentUser) {
    return Promise.resolve(auth.currentUser);
  }
  return new Promise((resolve) => {
    let settled = false;
    let timer: number | null = null;
    let unsubscribe = () => {};

    const finish = (user: User | null) => {
      if (settled) return;
      settled = true;
      if (timer !== null && typeof window !== 'undefined') {
        window.clearTimeout(timer);
      }
      unsubscribe();
      resolve(user);
    };

    if (typeof window !== 'undefined' && timeoutMs > 0) {
      timer = window.setTimeout(() => finish(auth.currentUser), timeoutMs);
    }

    unsubscribe = onAuthStateChanged(
      auth,
      (user) => finish(user),
      () => finish(auth.currentUser)
    );
  });
}

export async function isAuthorizedAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if (user.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  try {
    const snap = await getDoc(doc(getAdminDb(), 'admins', user.uid));
    return snap.exists() && snap.data()?.role === 'admin';
  } catch {
    return false;
  }
}

export async function signInAdminWithGoogle(): Promise<User> {
  const auth = getAdminAuth();
  const result = await signInWithPopup(auth, googleProvider);
  const user = result.user;
  const allowed = await isAuthorizedAdmin(user);
  if (!allowed) {
    await signOut(auth);
    throw new Error(
      `当前账号（${user.email || '未知'}）没有管理员权限，请使用管理员 Google 账号（${ADMIN_EMAIL}）登录。`
    );
  }
  return user;
}

export async function signOutAdminGoogle(): Promise<void> {
  if (!adminAuthInstance) return;
  await signOut(adminAuthInstance);
}

export function subscribeAuth(cb: (user: User | null) => void): () => void {
  const auth = getAdminAuth();
  return onAuthStateChanged(auth, cb);
}
