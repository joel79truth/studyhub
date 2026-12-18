// ============================================================
// AppShell.jsx
//
// Persistent layout shell used across StudyHub routes.
// Hosts the desktop/tablet sidebar and mobile BottomNav around <Outlet />.
//
// Breakpoint Contract:
//   < 768px    — Mobile: Sidebar hidden; BottomNav rendered at bottom.
//   768–1023px — Tablet: Collapsed 68px icon rail, expandable on click.
//   ≥ 1024px   — Desktop: Fixed 250px full sidebar with branding, groups, and profile.
// ============================================================

import React, { memo, useState, useEffect } from 'react';
import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom';
import {
  PanelLeftClose,
  PanelLeftOpen,
  Share2,
} from 'lucide-react';
import { supabase } from '../supabase';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { subscribeSyncStatus } from '../lib/syncManager';
import { getOfflineSessionSnapshot } from '../lib/authGuard';
import { shareStudyHub } from '../utils/shareApp';
import { BottomNav } from './BottomNav';
import {
  PRIMARY_NAV,
  SECONDARY_NAV,
  ACCOUNT_NAV,
} from '../config/navigation';

// ─── Section Header ──────────────────────────────────────────
const NavSection = ({ label, children }) => (
  <div className="space-y-1">
    <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider px-3 pb-1 select-none">
      {label}
    </p>
    <ul className="space-y-0.5">{children}</ul>
  </div>
);

// ─── Full Sidebar Nav Item ───────────────────────────────────
const SidebarItem = memo(({ to, icon: Icon, label, end, onClick }) => (
  <li>
    <NavLink
      to={to}
      end={end}
      prefetch="intent"
      onClick={onClick}
      className={({ isActive }) =>
        [
          'group flex items-center gap-3 w-full px-3 py-2.5 rounded-xl text-sm transition-all duration-150 select-none',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600',
          isActive
            ? 'bg-blue-50 text-blue-600 font-semibold shadow-xs'
            : 'text-slate-600 hover:bg-slate-100/70 hover:text-slate-900 font-medium',
        ].join(' ')
      }
    >
      {({ isActive }) => (
        <>
          <span
            className={[
              'flex-shrink-0 w-8 h-8 rounded-lg flex items-center justify-center transition-all duration-150',
              isActive
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-transparent text-slate-400 group-hover:bg-slate-100 group-hover:text-slate-700',
            ].join(' ')}
          >
            <Icon size={17} strokeWidth={isActive ? 2.5 : 1.75} />
          </span>
          <span className="truncate leading-none">{label}</span>
        </>
      )}
    </NavLink>
  </li>
));

// ─── Slim Rail Nav Item (Tablet) ─────────────────────────────
const RailItem = memo(({ to, icon: Icon, label, end }) => (
  <li>
    <NavLink
      to={to}
      end={end}
      prefetch="intent"
      title={label}
      aria-label={label}
      className={({ isActive }) =>
        [
          'flex items-center justify-center w-11 h-11 mx-auto rounded-xl transition-all duration-150 select-none',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600',
          isActive
            ? 'bg-blue-600 text-white shadow-sm'
            : 'text-slate-400 hover:text-slate-800 hover:bg-slate-100',
        ].join(' ')
      }
    >
      {({ isActive }) => (
        <Icon size={19} strokeWidth={isActive ? 2.5 : 1.75} />
      )}
    </NavLink>
  </li>
));

// ─── Avatar ───────────────────────────────────────────────────
const UserAvatar = memo(({ src, initials = 'U', size = 8 }) => {
  const [imgOk, setImgOk] = useState(!!src);
  useEffect(() => { setImgOk(!!src); }, [src]);

  const base = `rounded-full border-2 border-blue-600/30 object-cover flex-shrink-0`;
  const dim  = `w-${size} h-${size}`;

  if (imgOk && src) {
    return (
      <img
        src={src}
        alt="Profile"
        className={`${base} ${dim}`}
        onError={() => setImgOk(false)}
        loading="eager"
      />
    );
  }
  return (
    <div className={`${base} ${dim} bg-blue-600 flex items-center justify-center text-white font-bold text-xs shadow-xs`}>
      {initials || 'U'}
    </div>
  );
});

// ─── AppShell Component ──────────────────────────────────────
export const AppShell = memo(function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const isOnline = useOnlineStatus();
  const [wasOffline, setWasOffline] = useState(false);
  const [showReconnected, setShowReconnected] = useState(false);
  const [syncState, setSyncState] = useState({ syncing: false, pendingCount: 0, authExpired: false });

  useEffect(() => {
    return subscribeSyncStatus(setSyncState);
  }, []);

  useEffect(() => {
    if (!isOnline) {
      setWasOffline(true);
    } else if (wasOffline) {
      setShowReconnected(true);
      const timer = setTimeout(() => {
        setShowReconnected(false);
        setWasOffline(false);
      }, 3000);
      return () => clearTimeout(timer);
    }
  }, [isOnline, wasOffline]);

  // Tablet drawer expansion state (768–1023px)
  const [tabletExpanded, setTabletExpanded] = useState(false);

  // User profile state loaded from cache + synced with Supabase
  const [profile, setProfile] = useState(() => {
    try {
      const cached = JSON.parse(localStorage.getItem('homeDashboardCache') || '{}');
      const u = cached?.userData || {};
      const pic = localStorage.getItem('userProfilePic') || u.avatar_url || '';
      return {
        displayName: u.displayName || u.full_name || 'Student',
        role: u.role || 'LUANAR Student',
        initials: (u.displayName || u.full_name || 'U').slice(0, 2).toUpperCase(),
        profilePicSrc: pic,
      };
    } catch {
      return { displayName: 'Student', role: 'LUANAR Student', initials: 'U', profilePicSrc: '' };
    }
  });

  // Sync latest user profile on mount (skip network when offline)
  useEffect(() => {
    let isMounted = true;
    async function syncProfile() {
      try {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          const snap = getOfflineSessionSnapshot();
          if (isMounted && snap?.user) {
            const rawName = snap.user.user_metadata?.full_name || snap.user.email?.split('@')[0] || 'Student';
            setProfile((prev) => ({
              ...prev,
              displayName: prev.displayName === 'Student' ? rawName : prev.displayName,
              initials: prev.initials === 'U' ? rawName.slice(0, 2).toUpperCase() : prev.initials,
            }));
          }
          return;
        }
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.user) return;
        const { data } = await supabase
          .from('profiles')
          .select('name, profile_pic, role')
          .eq('id', session.user.id)
          .maybeSingle();

        if (isMounted && data) {
          const rawName = data.name || session.user.email?.split('@')[0] || 'Student';
          // Format as "First L." (title-cased)
          const parts = rawName.trim().split(/\s+/).filter(Boolean);
          let formattedName = rawName;
          if (parts.length > 1) {
            const first = parts[0].charAt(0).toUpperCase() + parts[0].slice(1).toLowerCase();
            const lastInitial = parts[parts.length - 1].charAt(0).toUpperCase() + '.';
            formattedName = `${first} ${lastInitial}`;
          } else if (parts.length === 1) {
            formattedName = parts[0].charAt(0).toUpperCase() + parts[0].slice(1).toLowerCase();
          }

          const pic = data.profile_pic || localStorage.getItem('userProfilePic') || '';
          setProfile({
            displayName: formattedName,
            role: data.role || 'LUANAR Student',
            initials: rawName.slice(0, 2).toUpperCase(),
            profilePicSrc: pic,
          });
        }
      } catch {}
    }
    syncProfile();
    return () => { isMounted = false; };
  }, []);

  // Auto-collapse expanded tablet sidebar on navigation & keep document.title in sync
  useEffect(() => {
    setTabletExpanded(false);
    const ROUTE_TITLES = {
      '/': 'Home',
      '/papers': 'Past Papers',
      '/programs': 'Study Notes',
      '/course': 'Courses',
      '/program-detail': 'Programme Details',
      '/quiz': 'Smart Quiz',
      '/timetable': 'Academic Calendar & Timetable',
      '/tutorials': 'Tutorials',
      '/request': 'Request Notes',
      '/Request': 'Request Notes',
      '/profile': 'Profile',
      '/settings': 'Settings & Updates',
      '/AiChat': 'StudyBot AI',
      '/leaderboard': 'Leaderboard',
    };
    const match = Object.keys(ROUTE_TITLES).find((p) =>
      p === '/' ? location.pathname === '/' : location.pathname.startsWith(p)
    );
    document.title = match
      ? `${ROUTE_TITLES[match]} · StudyHub LUANAR`
      : 'StudyHub LUANAR';
  }, [location.pathname]);

  const allNavItems = [...PRIMARY_NAV, ...SECONDARY_NAV, ...ACCOUNT_NAV];

  return (
    <div className="flex h-screen h-[100svh] w-full overflow-hidden bg-slate-50 text-slate-900 antialiased font-sans">
      
      {/* ─── DESKTOP FULL SIDEBAR (≥1024px) ─── */}
      <aside
        className={[
          'hidden lg:flex flex-col w-[250px] flex-shrink-0',
          'h-full bg-white border-r border-slate-200/80',
          'shadow-[1px_0_4px_0_rgba(15,23,42,0.03)] z-30',
        ].join(' ')}
      >
        {/* Brand header */}
        <div className="flex items-center gap-2.5 px-5 py-5 border-b border-slate-100 flex-shrink-0">
          <div className="w-8 h-8 rounded-lg overflow-hidden bg-blue-600 flex-shrink-0 shadow-xs">
            <img src="/images/luanar7.png" alt="LUANAR" className="w-full h-full object-cover" loading="eager" />
          </div>
          <div className="min-w-0">
            <div className="font-bold leading-none text-[17px] text-slate-900 flex items-center gap-2" style={{ letterSpacing: '-0.01em' }}>
              <span>StudyHub</span>
              <span className="text-blue-600 bg-blue-50 font-bold text-[10px] px-2 py-0.5 rounded-full tracking-wider uppercase whitespace-nowrap">
                LUANAR
              </span>
            </div>
          </div>
        </div>

        {/* Navigation sections */}
        <nav className="flex-1 overflow-y-auto px-3.5 py-4 space-y-6">
          <NavSection label="Study">
            {PRIMARY_NAV.map(item => (
              <SidebarItem key={item.to} {...item} />
            ))}
          </NavSection>

          <NavSection label="More">
            {SECONDARY_NAV.map(item => (
              <SidebarItem key={item.to} {...item} />
            ))}
          </NavSection>

          <NavSection label="Account">
            {ACCOUNT_NAV.map(item => (
              <SidebarItem key={item.to} {...item} />
            ))}
          </NavSection>
        </nav>

        {/* Share StudyHub Button */}
        <div className="flex-shrink-0 px-3.5 pb-2 pt-1 border-t border-slate-100">
          <button
            onClick={() => shareStudyHub()}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border border-emerald-200/60 bg-emerald-50/70 hover:bg-emerald-100/80 text-emerald-800 transition-all duration-150 text-sm font-semibold select-none cursor-pointer group shadow-2xs"
            title="Invite a classmate to StudyHub"
          >
            <span className="w-8 h-8 rounded-lg bg-[#25D366] text-white flex items-center justify-center flex-shrink-0 group-hover:scale-105 transition-transform shadow-xs">
              <Share2 size={16} strokeWidth={2.2} />
            </span>
            <div className="flex-1 text-left min-w-0">
              <p className="text-xs font-bold leading-tight text-emerald-950">Share StudyHub</p>
              <p className="text-[10.5px] text-emerald-600 font-medium leading-tight mt-0.5 truncate">Invite classmates</p>
            </div>
          </button>
        </div>

        {/* User profile card at the bottom */}
        <div className="flex-shrink-0 border-t border-slate-100 p-3">
          <button
            onClick={() => navigate('/profile')}
            className={[
              'w-full flex items-center gap-3 p-2.5 rounded-xl border border-slate-100 bg-slate-50/50',
              'hover:bg-slate-100/70 hover:border-slate-200 transition-all duration-150',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600',
              'text-left cursor-pointer',
            ].join(' ')}
            title="View profile"
          >
            <UserAvatar src={profile.profilePicSrc} initials={profile.initials} size={8} />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-slate-900 truncate leading-tight">{profile.displayName}</p>
              <p className="text-xs text-slate-500 truncate leading-tight mt-0.5">{profile.role}</p>
            </div>
          </button>
        </div>
      </aside>

      {/* ─── TABLET SLIM RAIL (768–1023px) ─── */}
      <aside
        className={[
          'hidden md:flex lg:hidden flex-col w-[68px] flex-shrink-0',
          'h-full bg-white border-r border-slate-200/80',
          'shadow-[1px_0_4px_0_rgba(0,0,0,0.02)] z-30',
        ].join(' ')}
      >
        {/* Brand seal & expand button */}
        <div className="flex flex-col items-center py-3.5 border-b border-slate-100 flex-shrink-0 gap-2">
          <div className="w-8 h-8 rounded-lg overflow-hidden bg-blue-600 shadow-xs">
            <img src="/images/luanar7.png" alt="LUANAR" className="w-full h-full object-cover" loading="eager" />
          </div>
          <button
            onClick={() => setTabletExpanded(p => !p)}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            title="Expand sidebar"
            aria-label="Expand sidebar"
          >
            <PanelLeftOpen size={16} />
          </button>
        </div>

        {/* Icon rail navigation */}
        <nav className="flex-1 overflow-y-auto py-3 px-1.5">
          <ul className="space-y-1.5">
            {allNavItems.map(item => (
              <RailItem key={item.to} {...item} />
            ))}
          </ul>
        </nav>

        {/* Tablet Slim Rail Share Button */}
        <div className="flex-shrink-0 py-2 border-t border-slate-100 flex justify-center">
          <button
            onClick={() => shareStudyHub()}
            title="Share StudyHub"
            aria-label="Share StudyHub"
            className="flex items-center justify-center w-11 h-11 mx-auto rounded-xl text-white bg-[#25D366] hover:bg-[#20ba59] transition-all shadow-xs select-none cursor-pointer hover:scale-105 active:scale-95"
          >
            <Share2 size={18} strokeWidth={2.2} />
          </button>
        </div>

        {/* Profile avatar at the bottom */}
        <div className="flex-shrink-0 border-t border-slate-100 py-3 flex justify-center">
          <NavLink
            to="/profile"
            title={profile.displayName}
            aria-label="View profile"
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-full"
          >
            <UserAvatar src={profile.profilePicSrc} initials={profile.initials} size={8} />
          </NavLink>
        </div>
      </aside>

      {/* ─── TABLET EXPANDED OVERLAY SIDEBAR (768–1023px) ─── */}
      {tabletExpanded && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-2xs transition-opacity duration-200"
            onClick={() => setTabletExpanded(false)}
          />
          <div className="relative flex flex-col w-[260px] h-full bg-white shadow-2xl z-10 border-r border-slate-200 animate-slide-right">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 flex-shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg overflow-hidden bg-blue-600">
                  <img src="/images/luanar7.png" alt="LUANAR" className="w-full h-full object-cover" />
                </div>
                <span className="font-bold text-slate-900 text-sm">StudyHub LUANAR</span>
              </div>
              <button
                onClick={() => setTabletExpanded(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                title="Collapse sidebar"
              >
                <PanelLeftClose size={18} />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto px-3.5 py-4 space-y-6">
              <NavSection label="Study">
                {PRIMARY_NAV.map(item => (
                  <SidebarItem key={item.to} {...item} onClick={() => setTabletExpanded(false)} />
                ))}
              </NavSection>
              <NavSection label="More">
                {SECONDARY_NAV.map(item => (
                  <SidebarItem key={item.to} {...item} onClick={() => setTabletExpanded(false)} />
                ))}
              </NavSection>
              <NavSection label="Account">
                {ACCOUNT_NAV.map(item => (
                  <SidebarItem key={item.to} {...item} onClick={() => setTabletExpanded(false)} />
                ))}
              </NavSection>
            </nav>

            {/* Share StudyHub Button */}
            <div className="px-3.5 pb-2 pt-1 border-t border-slate-100 flex-shrink-0">
              <button
                onClick={() => { shareStudyHub(); setTabletExpanded(false); }}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border border-emerald-200/60 bg-emerald-50/70 hover:bg-emerald-100/80 text-emerald-800 transition-all duration-150 text-sm font-semibold select-none cursor-pointer group shadow-2xs"
                title="Invite a classmate to StudyHub"
              >
                <span className="w-8 h-8 rounded-lg bg-[#25D366] text-white flex items-center justify-center flex-shrink-0 group-hover:scale-105 transition-transform shadow-xs">
                  <Share2 size={16} strokeWidth={2.2} />
                </span>
                <div className="flex-1 text-left min-w-0">
                  <p className="text-xs font-bold leading-tight text-emerald-950">Share StudyHub</p>
                  <p className="text-[10.5px] text-emerald-600 font-medium leading-tight mt-0.5 truncate">Invite classmates</p>
                </div>
              </button>
            </div>

            <div className="p-3 border-t border-slate-100 flex-shrink-0">
              <button
                onClick={() => { navigate('/profile'); setTabletExpanded(false); }}
                className="w-full flex items-center gap-3 p-2.5 rounded-xl border border-slate-100 bg-slate-50 text-left"
              >
                <UserAvatar src={profile.profilePicSrc} initials={profile.initials} size={8} />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">{profile.displayName}</p>
                  <p className="text-[11px] text-slate-400 truncate">{profile.role}</p>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── MAIN CONTENT VIEWPORT ─── */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-y-auto relative">
        {!isOnline && (
          <div className="bg-amber-600 text-white text-xs font-semibold py-1.5 px-3 text-center flex items-center justify-center gap-1.5 select-none shadow-sm z-30 flex-shrink-0">
            <span className="w-2 h-2 rounded-full bg-amber-200 animate-pulse" />
            <span>
              Offline Mode &bull; Saved notes &amp; quizzes ready
              {syncState.pendingCount > 0 ? ` · ${syncState.pendingCount} queued` : ''}
            </span>
          </div>
        )}
        {isOnline && syncState.authExpired && syncState.pendingCount > 0 && (
          <div className="bg-rose-600 text-white text-xs font-semibold py-1.5 px-3 text-center flex items-center justify-center gap-2 select-none shadow-sm z-30 flex-shrink-0">
            <span>Session expired &bull; Sign in to sync {syncState.pendingCount} pending item{syncState.pendingCount === 1 ? '' : 's'}</span>
            <button
              onClick={() => navigate('/login')}
              className="underline font-bold whitespace-nowrap hover:opacity-90"
            >
              Sign in
            </button>
          </div>
        )}
        {isOnline && !syncState.authExpired && syncState.syncing && (
          <div className="bg-blue-600 text-white text-xs font-semibold py-1.5 px-3 text-center flex items-center justify-center gap-1.5 select-none shadow-sm z-30 flex-shrink-0">
            <span className="w-2 h-2 rounded-full bg-blue-200 animate-ping" />
            <span>Syncing {syncState.pendingCount || ''} offline change{syncState.pendingCount === 1 ? '' : 's'}…</span>
          </div>
        )}
        {isOnline && !syncState.syncing && !syncState.authExpired && showReconnected && (
          <div className="bg-emerald-600 text-white text-xs font-semibold py-1.5 px-3 text-center flex items-center justify-center gap-1.5 select-none shadow-sm z-30 flex-shrink-0">
            <span>&bull; Back online{syncState.lastSyncedAt ? ' · Progress synced' : ''}</span>
          </div>
        )}
        <Outlet />

        {/* ─── MOBILE BOTTOM NAV (<768px ONLY) ─── */}
        <BottomNav />
      </div>

    </div>
  );
});

export default AppShell;
