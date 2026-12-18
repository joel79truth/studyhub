/**
 * LeaderboardPage.jsx
 * Full-page leaderboard — accessible from sidebar nav (/leaderboard).
 * Shows Weekly, All-Time, and My Program tabs with top-10 rankings.
 */

import { useState, useEffect } from 'react';
import { supabase } from '../supabase';
import Leaderboard from '../components/Leaderboard';
import { Trophy } from 'lucide-react';

export default function LeaderboardPage() {
  const [userId, setUserId] = useState(null);
  const [userProgram, setUserProgram] = useState('');

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session?.user) return;
      setUserId(session.user.id);
      supabase
        .from('profiles')
        .select('program')
        .eq('id', session.user.id)
        .single()
        .then(({ data }) => setUserProgram(data?.program || ''));
    });
  }, []);

  return (
    <div style={{
      minHeight: '100svh',
      background: 'var(--surface-canvas)',
      fontFamily: 'var(--sans)',
    }}>
      {/* Page header */}
      <div style={{
        padding: '24px 20px 16px',
        background: '#fff',
        borderBottom: '1px solid var(--surface-border)',
        display: 'flex', alignItems: 'center', gap: 12,
      }}>
        <div style={{
          width: 40, height: 40, borderRadius: 12,
          background: 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%)',
          boxShadow: '0 4px 12px rgba(245, 158, 11, 0.25)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          flexShrink: 0,
        }}>
          <Trophy size={20} color="#fff" />
        </div>
        <div>
          <h1 style={{ fontSize: 18, fontWeight: 800, color: 'var(--content-title)', margin: 0 }}>Leaderboard</h1>
          <p style={{ fontSize: 12.5, color: 'var(--content-muted)', marginTop: 2 }}>
            Top quizzers at LUANAR this week
          </p>
        </div>
      </div>

      {/* Leaderboard component — full mode (not compact) */}
      <div style={{ padding: '16px 16px 96px' }}>
        <Leaderboard
          userId={userId}
          userProgram={userProgram}
          compact={false}
        />
      </div>
    </div>
  );
}
