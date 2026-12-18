// src/lib/syncManager.js
// Unified background synchronization manager for offline-first actions in StudyHub.
// Drains queued mutations from IndexedDB (storageCore) with idempotency keys,
// request timeouts, exponential backoff, auth-expiry protection, and foreground/online triggers.

import {
  getSyncQueue,
  removeSyncItem,
  incrementSyncAttempts,
  enqueueSyncItem,
  pruneForeignSyncItems,
} from './storageCore';
import { supabase } from '../supabase';
import { API_BASE_URL } from './apiConfig';

const REQUEST_TIMEOUT_MS = 12000;
const MAX_ATTEMPTS = 5;

let isFlushing = false;
let retryTimer = null;
const listeners = new Set();
let lastStatus = { syncing: false, pendingCount: 0, authExpired: false, lastSyncedAt: null };

const notifyListeners = (partial) => {
  lastStatus = { ...lastStatus, ...partial };
  listeners.forEach((fn) => {
    try {
      fn(lastStatus);
    } catch (_) {}
  });
};

export function subscribeSyncStatus(fn) {
  listeners.add(fn);
  try {
    fn(lastStatus);
  } catch (_) {}
  return () => listeners.delete(fn);
}

export async function getPendingSyncCount() {
  const queue = await getSyncQueue().catch(() => []);
  return queue.length;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Migrate any legacy localStorage queues (Quiz pending submissions & PastPapers sync queue)
 * into the unified IndexedDB syncQueue so one engine handles everything durably.
 */
async function absorbLegacyQueues(userId) {
  try {
    const rawQuiz = localStorage.getItem('studyhub_pending_submissions');
    if (rawQuiz) {
      const items = JSON.parse(rawQuiz);
      if (Array.isArray(items) && items.length > 0) {
        for (const item of items) {
          const { _queuedAt, ...payload } = item;
          await enqueueSyncItem('quiz_submission', payload, {
            userId,
            dedupeKey: payload.questionId
              ? `quiz:${payload.sessionId || 'anon'}:${payload.questionId}`
              : undefined,
          });
        }
      }
      localStorage.removeItem('studyhub_pending_submissions');
    }
  } catch (_) {}

  try {
    const rawPapers = localStorage.getItem('sh_sync_queue_v1');
    if (rawPapers) {
      const items = JSON.parse(rawPapers);
      if (Array.isArray(items) && items.length > 0) {
        const typeMap = {
          save: 'save_question',
          unsave: 'unsave_question',
          flag: 'flag_question',
          reviewed: 'mark_reviewed',
        };
        for (const item of items) {
          const mapped = typeMap[item.type];
          if (!mapped) continue;
          await enqueueSyncItem(
            mapped,
            {
              questionId: item.questionId,
              paperId: item.paperId || null,
              reason: item.reason,
            },
            {
              userId,
              dedupeKey: `${mapped}:${item.questionId}`,
            }
          );
        }
      }
      localStorage.removeItem('sh_sync_queue_v1');
    }
  } catch (_) {}
}

function scheduleRetry(attempts = 1) {
  if (retryTimer) clearTimeout(retryTimer);
  const delayMs = Math.min(60000, 2500 * Math.pow(2, Math.max(0, attempts - 1)));
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      flushSyncQueue();
    }
  }, delayMs);
}

export async function flushSyncQueue() {
  if (isFlushing || typeof navigator === 'undefined' || !navigator.onLine) {
    const pendingCount = await getPendingSyncCount();
    notifyListeners({ syncing: false, pendingCount });
    return;
  }

  isFlushing = true;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }

  try {
    const { data: { session } } = await supabase.auth.getSession();
    const userId = session?.user?.id || null;
    const token = session?.access_token || null;

    if (userId) {
      await pruneForeignSyncItems(userId);
    }

    await absorbLegacyQueues(userId);

    const queue = await getSyncQueue();
    if (!queue.length) {
      notifyListeners({ syncing: false, pendingCount: 0, authExpired: false });
      return;
    }

    // Require an authenticated session for protected backend endpoints
    if (!token) {
      notifyListeners({
        syncing: false,
        pendingCount: queue.length,
        authExpired: true,
      });
      return;
    }

    notifyListeners({ syncing: true, pendingCount: queue.length, authExpired: false });

    let syncedAny = false;

    for (const item of queue) {
      if (item.attempts >= MAX_ATTEMPTS) {
        await removeSyncItem(item.id);
        continue;
      }

      let outcome = 'retry'; // 'ok' | 'drop' | 'auth' | 'retry'
      let errorMsg = '';

      try {
        const headers = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Idempotency-Key': item.operationId || String(item.id),
        };

        if (item.type === 'quiz_submission') {
          const res = await fetchWithTimeout(`${API_BASE_URL}/api/exam/submit-answer`, {
            method: 'POST',
            headers,
            body: JSON.stringify(item.payload),
          });
          if (res.ok) outcome = 'ok';
          else if (res.status === 401 || res.status === 403) outcome = 'auth';
          else if (res.status >= 400 && res.status < 500 && res.status !== 429) outcome = 'drop';
          else errorMsg = `HTTP ${res.status}`;
        } else if (item.type === 'profile_streak' && userId) {
          const { error } = await supabase.from('profiles').upsert({
            ...item.payload,
            id: userId,
          });
          outcome = error ? 'retry' : 'ok';
          if (error) errorMsg = error.message;
        } else if (item.type === 'flag_question') {
          const res = await fetchWithTimeout(`${API_BASE_URL}/api/exam/questions/flag`, {
            method: 'POST',
            headers,
            body: JSON.stringify(item.payload),
          });
          if (res.ok) outcome = 'ok';
          else if (res.status === 401 || res.status === 403) outcome = 'auth';
          else if (res.status >= 400 && res.status < 500 && res.status !== 429) outcome = 'drop';
          else errorMsg = `HTTP ${res.status}`;
        } else if (item.type === 'save_question') {
          const res = await fetchWithTimeout(`${API_BASE_URL}/api/exam/saved-questions`, {
            method: 'POST',
            headers,
            body: JSON.stringify(item.payload),
          });
          if (res.ok) outcome = 'ok';
          else if (res.status === 401 || res.status === 403) outcome = 'auth';
          else if (res.status >= 400 && res.status < 500 && res.status !== 429) outcome = 'drop';
          else errorMsg = `HTTP ${res.status}`;
        } else if (item.type === 'unsave_question') {
          const res = await fetchWithTimeout(`${API_BASE_URL}/api/exam/saved-questions/remove`, {
            method: 'POST',
            headers,
            body: JSON.stringify(item.payload),
          });
          if (res.ok) outcome = 'ok';
          else if (res.status === 401 || res.status === 403) outcome = 'auth';
          else if (res.status >= 400 && res.status < 500 && res.status !== 429) outcome = 'drop';
          else errorMsg = `HTTP ${res.status}`;
        } else if (item.type === 'mark_reviewed') {
          const res = await fetchWithTimeout(`${API_BASE_URL}/api/exam/questions/mark-reviewed`, {
            method: 'POST',
            headers,
            body: JSON.stringify(item.payload),
          });
          if (res.ok) outcome = 'ok';
          else if (res.status === 401 || res.status === 403) outcome = 'auth';
          else if (res.status >= 400 && res.status < 500 && res.status !== 429) outcome = 'drop';
          else errorMsg = `HTTP ${res.status}`;
        } else {
          outcome = 'drop';
        }
      } catch (syncErr) {
        errorMsg = syncErr?.message || 'Network error';
        outcome = 'retry';
      }

      if (outcome === 'ok' || outcome === 'drop') {
        await removeSyncItem(item.id);
        if (outcome === 'ok') syncedAny = true;
      } else if (outcome === 'auth') {
        notifyListeners({ authExpired: true });
        break;
      } else {
        await incrementSyncAttempts(item.id, errorMsg);
        scheduleRetry((item.attempts || 0) + 1);
        break;
      }
    }

    const remaining = await getSyncQueue().catch(() => []);
    notifyListeners({
      syncing: false,
      pendingCount: remaining.length,
      lastSyncedAt: syncedAny ? Date.now() : lastStatus.lastSyncedAt,
    });
  } catch (err) {
    console.warn('[syncManager] Queue flush error:', err);
    const remaining = await getSyncQueue().catch(() => []);
    notifyListeners({ syncing: false, pendingCount: remaining.length });
  } finally {
    isFlushing = false;
  }
}

// Auto-trigger sync on reconnect, foreground return, and initial boot
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    flushSyncQueue();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      flushSyncQueue();
    }
  });

  setTimeout(() => {
    if (navigator.onLine) flushSyncQueue();
    else getPendingSyncCount().then((pendingCount) => notifyListeners({ pendingCount }));
  }, 2500);
}
