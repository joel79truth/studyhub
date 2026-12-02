// supabase.js
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = "https://hlxoojajdzsjietcwvop.supabase.co";
// ✅ Use the ANON key (role: 'anon') – NOT the service_role key
const supabaseAnonKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhseG9vamFqZHpzamlldGN3dm9wIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM3NDgwMzgsImV4cCI6MjEwOTMyNDAzOH0.N0jwEpYYgzavW7kbYPIfTgDGSID-11a3qiDDxwxaqPE";

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

export function normalizeSupabaseUrl(url) {
  if (!url || typeof url !== 'string') return url;
  let normalized = url.replace(/qosudbigoxwzbdqkdecz\.supabase\.co/g, 'hlxoojajdzsjietcwvop.supabase.co');
  if (normalized.includes('/storage/v1/object/')) {
    const queryIdx = normalized.search(/[?#]/);
    const base = queryIdx === -1 ? normalized : normalized.slice(0, queryIdx);
    const suffix = queryIdx === -1 ? '' : normalized.slice(queryIdx);
    let fixedBase = base;
    // Unwrap double/multi-encoded %25XX sequences (e.g. %2520 -> %20, %252F -> %2F)
    for (let i = 0; i < 3 && /%25[0-9A-Fa-f]{2}/.test(fixedBase); i++) {
      fixedBase = fixedBase.replace(/%25([0-9A-Fa-f]{2})/g, '%$1');
    }
    normalized = fixedBase + suffix;
  }
  return normalized;
}
