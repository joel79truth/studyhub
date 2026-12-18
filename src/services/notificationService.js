// ============================================================================
// Frontend Notification Preferences & Engagement Tracking Service
// ============================================================================
import { supabase } from '../supabase';
import { API_BASE_URL } from '../lib/apiConfig';

async function getAccessToken() {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.access_token || null;
  } catch {
    return null;
  }
}

export async function trackNotificationEvent(event, { notifId = null } = {}) {
  try {
    const token = await getAccessToken();
    if (!token) return;
    const localHour = new Date().getHours();
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Blantyre';

    await fetch(`${API_BASE_URL}/api/notifications/track`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ event, notifId, localHour, timezone }),
      keepalive: true,
    });
  } catch {
    // Non-blocking
  }
}

export async function fetchNotificationPreferences() {
  const token = await getAccessToken();
  if (!token) return null;
  const res = await fetch(`${API_BASE_URL}/api/notifications/preferences`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Failed to load notification preferences');
  return res.json();
}

export async function saveNotificationPreferences(updates) {
  const token = await getAccessToken();
  if (!token) throw new Error('Not authenticated');
  const res = await fetch(`${API_BASE_URL}/api/notifications/preferences`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(updates),
  });
  if (!res.ok) throw new Error('Failed to save notification preferences');
  return res.json();
}

export async function fetchNotificationMetrics(days = 30) {
  const token = await getAccessToken();
  if (!token) return null;
  const res = await fetch(`${API_BASE_URL}/api/notifications/metrics?days=${days}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Failed to load notification metrics');
  return res.json();
}
