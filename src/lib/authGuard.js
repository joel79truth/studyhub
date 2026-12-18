import { supabase } from '../supabase';
import { del } from 'idb-keyval';
import { pruneForeignSyncItems } from './storageCore';

const OFFLINE_SESSION_KEY = 'studyhub_auth_session';

const USER_SCOPED_LOCAL_KEYS = [
  'homeDashboardCache',
  'studyhub_full_profile_cache',
  'studyhub_pending_submissions',
  'sh_sync_queue_v1',
  'savedQuestions',
  'studyhub_quiz_state',
  'studyhub_stats',
  'quizSetupCache',
];

/**
 * Clear all user-scoped local caches (e.g. on sign-out or user switch on a shared device).
 * Preserves explicitly downloaded public course documents unless cleared in Settings.
 */
export async function clearAllUserScopedCaches() {
  try {
    USER_SCOPED_LOCAL_KEYS.forEach((k) => localStorage.removeItem(k));
    localStorage.removeItem(OFFLINE_SESSION_KEY);
    await del('studyhub-query-cache').catch(() => {});
  } catch {}
}

/**
 * Save an offline session snapshot to localStorage so the app can verify
 * identity and render personal data even when completely disconnected.
 * If a different user signs in on this device, clears previous user's private caches.
 */
export function saveOfflineSessionSnapshot(session) {
  if (!session?.user) return;
  try {
    const prevRaw = localStorage.getItem(OFFLINE_SESSION_KEY);
    if (prevRaw) {
      const prev = JSON.parse(prevRaw);
      if (prev?.user?.id && prev.user.id !== session.user.id) {
        USER_SCOPED_LOCAL_KEYS.forEach((k) => localStorage.removeItem(k));
        del('studyhub-query-cache').catch(() => {});
        pruneForeignSyncItems(session.user.id).catch(() => {});
      }
    }

    const snapshot = {
      user: {
        id: session.user.id,
        email: session.user.email,
        user_metadata: session.user.user_metadata || {},
      },
      savedAt: Date.now(),
      expiresAt: session.expires_at ? session.expires_at * 1000 : Date.now() + 30 * 24 * 60 * 60 * 1000,
    };
    localStorage.setItem(OFFLINE_SESSION_KEY, JSON.stringify(snapshot));
  } catch (err) {
    console.warn('[authGuard] Could not save offline session snapshot:', err);
  }
}

/**
 * Race supabase.auth.getSession() against a short timeout so flaky/dead
 * mobile networks ("lie-fi") never stall application startup.
 */
export async function getSessionWithTimeout(timeoutMs = 2500) {
  try {
    const result = await Promise.race([
      supabase.auth.getSession(),
      new Promise((resolve) =>
        setTimeout(() => resolve({ data: { session: null }, timedOut: true }), timeoutMs)
      ),
    ]);
    return result;
  } catch (err) {
    return { data: { session: null }, error: err };
  }
}

/**
 * Retrieve the offline session snapshot. Returns null if absent.
 */
export function getOfflineSessionSnapshot() {
  try {
    const raw = localStorage.getItem(OFFLINE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // Allow up to 30 days of offline grace period
    const GRACE_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;
    if (parsed.savedAt && (Date.now() - parsed.savedAt > GRACE_PERIOD_MS)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Clear the offline session snapshot on explicit sign-out or corrupted token.
 */
export function clearOfflineSessionSnapshot() {
  try {
    localStorage.removeItem(OFFLINE_SESSION_KEY);
  } catch {}
}

/**
 * Detects a corrupted Supabase session where the stored `user.id` doesn't
 * match the `sub` claim embedded in the stored `access_token`.
 *
 * Safe for offline: if the user is offline, trusts the offline session snapshot
 * instead of forcing a sign-out.
 */
export async function ensureConsistentSession() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const offlineSnap = getOfflineSessionSnapshot();
    return !!offlineSnap;
  }

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    const offlineSnap = getOfflineSessionSnapshot();
    return !!offlineSnap;
  }

  try {
    const payload = JSON.parse(atob(session.access_token.split('.')[1]));
    if (payload.sub !== session.user.id) {
      console.error(
        'Corrupted Supabase session detected (user.id !== access_token sub). Forcing sign-out.',
        { userId: session.user.id, tokenSub: payload.sub }
      );
      clearOfflineSessionSnapshot();
      await supabase.auth.signOut();
      return false;
    }
    // Save healthy session snapshot
    saveOfflineSessionSnapshot(session);
  } catch (e) {
    console.error('Failed to decode/validate session token — forcing sign-out.', e);
    clearOfflineSessionSnapshot();
    await supabase.auth.signOut();
    return false;
  }

  return true;
}
