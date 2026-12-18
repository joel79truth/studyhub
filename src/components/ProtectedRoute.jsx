import { useState, useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { supabase } from '../supabase';
import {
  getOfflineSessionSnapshot,
  saveOfflineSessionSnapshot,
  getSessionWithTimeout,
} from '../lib/authGuard';

export default function ProtectedRoute({ children }) {
  const [user, setUser] = useState(() => {
    // Instant optimistic restore from offline snapshot when disconnected
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return getOfflineSessionSnapshot()?.user ?? null;
    }
    return null;
  });
  const [authReady, setAuthReady] = useState(() => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return !!getOfflineSessionSnapshot()?.user;
    }
    return false;
  });

  useEffect(() => {
    let isMounted = true;

    // 1. Conclusively check current session state (with offline & lie-fi fallback)
    const initializeAuth = async () => {
      try {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          const offlineSnap = getOfflineSessionSnapshot();
          if (isMounted) {
            setUser(offlineSnap?.user ?? null);
            setAuthReady(true);
          }
          return;
        }

        const { data: { session }, timedOut } = await getSessionWithTimeout(2500);
        if (session) {
          saveOfflineSessionSnapshot(session);
        }
        if (isMounted) {
          let activeUser = session?.user ?? null;
          if (!activeUser && (timedOut || !navigator.onLine)) {
            const offlineSnap = getOfflineSessionSnapshot();
            if (offlineSnap?.user) {
              activeUser = offlineSnap.user;
            }
          }
          setUser(activeUser);
          setAuthReady(true);
        }
      } catch (err) {
        console.error("Auth check failed:", err);
        if (isMounted) {
          const offlineSnap = getOfflineSessionSnapshot();
          setUser(offlineSnap?.user ?? null);
          setAuthReady(true);
        }
      }
    };

    initializeAuth();

    // 2. Continuous subscription for subsequent session changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (isMounted) {
        if (session) {
          saveOfflineSessionSnapshot(session);
          setUser(session.user);
        } else if (event === 'SIGNED_OUT') {
          setUser(null);
        } else if (typeof navigator !== 'undefined' && !navigator.onLine) {
          const offlineSnap = getOfflineSessionSnapshot();
          setUser(offlineSnap?.user ?? null);
        } else {
          setUser(null);
        }
        setAuthReady(true);
      }
    });

    return () => {
      isMounted = false;
      subscription?.unsubscribe();
    };
  }, []);

  // Visual anchor: Holds screen layout stable until auth resolution
  if (!authReady) {
    return (
      <div className="min-h-screen min-h-[100svh] flex items-center justify-center bg-slate-50">
        <div className="w-9 h-9 border-[3px] border-blue-600 border-t-transparent rounded-full animate-spin" role="status" aria-label="Checking session" />
      </div>
    );
  }

  const isPreview = typeof window !== 'undefined' && window.location.search.includes('preview=true');

  if (!user && !isPreview) {
    return <Navigate to="/login" replace />;
  }

  return children;
}
