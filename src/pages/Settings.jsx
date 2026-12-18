// src/pages/Settings.jsx
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../supabase';
import { updateService } from '../services/updateService';
import UpdateModal from '../components/UpdateModal';
import { getStorageQuota, listAllOfflineDocuments, clearAllOfflineDocuments } from '../lib/storageCore';
import { clearAllUserScopedCaches } from '../lib/authGuard';
import { fetchNotificationPreferences, saveNotificationPreferences } from '../services/notificationService';
import './Settings.css';

const Settings = () => {
  const navigate = useNavigate();
  const [user, setUser] = useState(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [darkMode, setDarkMode] = useState(() => {
    return localStorage.getItem('theme') === 'dark';
  });
  const [notifications, setNotifications] = useState(true);
  const [notifPrefs, setNotifPrefs] = useState({
    enabled: true,
    morning_enabled: true,
    afternoon_enabled: true,
    evening_enabled: true,
    quiz_challenges_enabled: true,
    quiet_hours_start: 22,
    quiet_hours_end: 7,
    max_per_day: 2,
  });
  const [learnedStudyHour, setLearnedStudyHour] = useState(null);
  const [savingNotifPrefs, setSavingNotifPrefs] = useState(false);
  const [email, setEmail] = useState('');
  const [program, setProgram] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState({ text: '', type: '' });

  // In-app updater states
  const [versionInfo, setVersionInfo] = useState({ versionName: '...', versionCode: 0 });
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [updateStatusText, setUpdateStatusText] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState(null);
  const [storageInfo, setStorageInfo] = useState({ usedMB: 0, totalMB: 0, percent: 0, fileCount: 0 });
  const [clearingStorage, setClearingStorage] = useState(false);

  useEffect(() => {
    updateService.getInstalledVersion().then(setVersionInfo);
    const loadStorage = async () => {
      const quota = await getStorageQuota();
      const docs = await listAllOfflineDocuments();
      setStorageInfo({ ...quota, fileCount: docs.length });
    };
    loadStorage();
  }, []);

  // 1. Check Supabase Auth Session
  useEffect(() => {
    let isMounted = true;

    const initAuth = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (isMounted) {
          if (session?.user) {
            setUser(session.user);
            setEmail(session.user.email || '');
          }
          setLoadingAuth(false);
        }
      } catch (err) {
        console.error('[Settings] Error checking session:', err);
        if (isMounted) setLoadingAuth(false);
      }
    };

    initAuth();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (isMounted) {
        if (session?.user) {
          setUser(session.user);
          setEmail(session.user.email || '');
        } else {
          setUser(null);
        }
        setLoadingAuth(false);
      }
    });

    return () => {
      isMounted = false;
      subscription?.unsubscribe();
    };
  }, []);

  // 2. Load Profile Data from Supabase
  useEffect(() => {
    if (!user) return;
    const fetchProfile = async () => {
      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('program')
          .eq('id', user.id)
          .maybeSingle();

        if (!error && data?.program) {
          setProgram(data.program);
        }
      } catch (err) {
        console.warn('[Settings] Failed to load profile:', err);
      }
    };
    fetchProfile();
    fetchNotificationPreferences()
      .then((res) => {
        if (res?.preferences) {
          setNotifPrefs((prev) => ({ ...prev, ...res.preferences }));
          setNotifications(Boolean(res.preferences.enabled));
        }
        if (res?.learnedStudyHour !== null && res?.learnedStudyHour !== undefined) {
          setLearnedStudyHour(res.learnedStudyHour);
        }
      })
      .catch(() => {});
  }, [user]);

  const updateNotifPref = async (patch) => {
    const next = { ...notifPrefs, ...patch };
    setNotifPrefs(next);
    if ('enabled' in patch) setNotifications(Boolean(patch.enabled));
    setSavingNotifPrefs(true);
    try {
      await saveNotificationPreferences(patch);
    } catch {
      setMessage({ text: '⚠️ Could not save notification preference right now.', type: 'error' });
    } finally {
      setSavingNotifPrefs(false);
    }
  };

  // Apply dark mode
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  }, [darkMode]);

  const handleSaveProfile = async () => {
    if (!user) return;
    setIsSaving(true);
    setMessage({ text: '', type: '' });
    try {
      const { error } = await supabase
        .from('profiles')
        .update({
          program: program,
          updated_at: new Date().toISOString(),
        })
        .eq('id', user.id);

      if (error) throw error;
      setMessage({ text: '✅ Profile updated successfully!', type: 'success' });
    } catch (err) {
      console.error(err);
      setMessage({ text: '❌ Failed to update profile. Please try again.', type: 'error' });
    }
    setIsSaving(false);
  };

  const handleLogout = async () => {
    if (window.confirm('Are you sure you want to log out?')) {
      try {
        await clearAllUserScopedCaches();
        await supabase.auth.signOut();
        navigate('/login');
      } catch (err) {
        console.error(err);
        alert('Logout failed. Please try again.');
      }
    }
  };

  const clearLocalData = () => {
    if (window.confirm('This will delete all your quiz history and local settings. Are you sure?')) {
      localStorage.removeItem('studyhub_stats');
      localStorage.removeItem('studyhub_quiz_state');
      localStorage.removeItem('theme');
      setMessage({ text: '✅ Local data cleared. Refresh to see changes.', type: 'success' });
      window.location.reload();
    }
  };

  const handleManualUpdateCheck = async () => {
    setIsCheckingUpdate(true);
    setUpdateStatusText('');
    try {
      const res = await updateService.checkForUpdates({ forceCheck: true });
      if (res?.hasUpdate) {
        setAvailableUpdate(res.updateInfo);
        setModalOpen(true);
        setUpdateStatusText('');
      } else if (res?.error) {
        setUpdateStatusText(`⚠️ Unable to check updates: ${res.error}`);
      } else {
        setUpdateStatusText('✨ You are already on the latest version of StudyHub!');
      }
    } catch (err) {
      setUpdateStatusText(`⚠️ Check failed: ${err.message}`);
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  if (loadingAuth) return <div className="settings-loading">Loading…</div>;
  if (!user) return <div className="settings-loading">Please log in to access settings.</div>;

  return (
    <div className="settings-page">
      <div className="settings-header">
        <button className="back-link" onClick={() => navigate(-1)}>
          <i className="fas fa-arrow-left"></i> Back
        </button>
        <h1><i className="fas fa-cog"></i> Settings</h1>
        <p className="text-muted">Manage your account and preferences</p>
      </div>

      {message.text && (
        <div className={`settings-message ${message.type}`}>{message.text}</div>
      )}

      <div className="settings-card">
        <h2>👤 Profile</h2>
        <div className="settings-group">
          <label>Email</label>
          <input type="email" value={email} disabled className="settings-input disabled" />
          <p className="field-note">Email associated with your StudyHub account.</p>
        </div>
        <div className="settings-group">
          <label>Program of Study</label>
          <input
            type="text"
            value={program}
            onChange={(e) => setProgram(e.target.value)}
            placeholder="e.g. Agricultural Economics"
            className="settings-input"
          />
        </div>
        <button
          className="btn btn-primary"
          onClick={handleSaveProfile}
          disabled={isSaving}
        >
          {isSaving ? 'Saving…' : 'Save Profile'}
        </button>
      </div>

      <div className="settings-card">
        <h2>🎨 Appearance</h2>
        <div className="settings-toggle">
          <span>Dark Mode</span>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={darkMode}
              onChange={() => setDarkMode(!darkMode)}
            />
            <span className="toggle-slider"></span>
          </label>
        </div>
      </div>

      <div className="settings-card">
        <h2>🔔 Study Companion Notifications</h2>
        <div className="settings-toggle">
          <span>Enable Smart Reminders</span>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={notifPrefs.enabled}
              disabled={savingNotifPrefs}
              onChange={(e) => updateNotifPref({ enabled: e.target.checked })}
            />
            <span className="toggle-slider"></span>
          </label>
        </div>

        {notifPrefs.enabled && (
          <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid rgba(148,163,184,0.2)', display: 'grid', gap: '10px' }}>
            <div className="settings-toggle">
              <span>☀️ Morning Planning (07:00 – 10:59)</span>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={notifPrefs.morning_enabled}
                  onChange={(e) => updateNotifPref({ morning_enabled: e.target.checked })}
                />
                <span className="toggle-slider"></span>
              </label>
            </div>
            <div className="settings-toggle">
              <span>🧠 Afternoon Study Check (12:00 – 16:59)</span>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={notifPrefs.afternoon_enabled}
                  onChange={(e) => updateNotifPref({ afternoon_enabled: e.target.checked })}
                />
                <span className="toggle-slider"></span>
              </label>
            </div>
            <div className="settings-toggle">
              <span>🌙 Evening Revision (18:00 – 21:30)</span>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={notifPrefs.evening_enabled}
                  onChange={(e) => updateNotifPref({ evening_enabled: e.target.checked })}
                />
                <span className="toggle-slider"></span>
              </label>
            </div>
            <div className="settings-toggle">
              <span>🌱 Quick Question Challenges</span>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={notifPrefs.quiz_challenges_enabled}
                  onChange={(e) => updateNotifPref({ quiz_challenges_enabled: e.target.checked })}
                />
                <span className="toggle-slider"></span>
              </label>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', marginTop: '6px' }}>
              <label style={{ fontSize: '0.85rem', display: 'flex', flexDirection: 'column', gap: '4px', flex: '1 1 120px' }}>
                <span>Quiet Hours Start</span>
                <select
                  className="settings-input"
                  value={notifPrefs.quiet_hours_start}
                  onChange={(e) => updateNotifPref({ quiet_hours_start: Number(e.target.value) })}
                >
                  {[20, 21, 22, 23, 0].map((h) => (
                    <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>
                  ))}
                </select>
              </label>
              <label style={{ fontSize: '0.85rem', display: 'flex', flexDirection: 'column', gap: '4px', flex: '1 1 120px' }}>
                <span>Quiet Hours End</span>
                <select
                  className="settings-input"
                  value={notifPrefs.quiet_hours_end}
                  onChange={(e) => updateNotifPref({ quiet_hours_end: Number(e.target.value) })}
                >
                  {[5, 6, 7, 8, 9].map((h) => (
                    <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>
                  ))}
                </select>
              </label>
              <label style={{ fontSize: '0.85rem', display: 'flex', flexDirection: 'column', gap: '4px', flex: '1 1 120px' }}>
                <span>Max Reminders / Day</span>
                <select
                  className="settings-input"
                  value={notifPrefs.max_per_day}
                  onChange={(e) => updateNotifPref({ max_per_day: Number(e.target.value) })}
                >
                  {[1, 2, 3].map((n) => (
                    <option key={n} value={n}>{n} per day</option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        )}

        {learnedStudyHour !== null && (
          <p className="field-note" style={{ marginTop: '10px' }}>
            ✨ StudyHub noticed you usually study around <strong>{String(learnedStudyHour).padStart(2, '0')}:00</strong> and times reminders around your routine.
          </p>
        )}
        <p className="field-note">You can also manage system notification permissions in your device settings.</p>
      </div>

      <div className="settings-card">
        <h2>📦 Offline Storage & Downloads</h2>
        <div style={{ marginBottom: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '6px' }}>
            <span><strong>{storageInfo.fileCount}</strong> saved document{storageInfo.fileCount === 1 ? '' : 's'}</span>
            <span className="text-muted">{storageInfo.usedMB} MB used</span>
          </div>
          <div style={{ width: '100%', height: '8px', background: '#e2e8f0', borderRadius: '4px', overflow: 'hidden' }}>
            <div style={{ width: `${Math.max(2, storageInfo.percent)}%`, height: '100%', background: '#059669', transition: 'width 0.3s' }} />
          </div>
        </div>
        <button
          className="btn btn-secondary"
          disabled={clearingStorage || storageInfo.fileCount === 0}
          onClick={async () => {
            if (window.confirm('Delete all offline downloaded documents to free up storage?')) {
              setClearingStorage(true);
              await clearAllOfflineDocuments();
              const quota = await getStorageQuota();
              setStorageInfo({ ...quota, fileCount: 0 });
              setClearingStorage(false);
              setMessage({ text: 'Offline documents removed.', type: 'success' });
            }
          }}
        >
          {clearingStorage ? 'Cleaning...' : 'Free Up Offline Documents'}
        </button>
        <p className="field-note">Manage files downloaded for zero-data offline reading.</p>
      </div>

      <div className="settings-card">
        <h2>🗑️ Data Management</h2>
        <button className="btn btn-danger" onClick={clearLocalData}>
          Clear All Local Data
        </button>
        <p className="field-note">This removes local cached quiz history and preferences from this device.</p>
      </div>

      <div className="settings-card">
        <h2>🚀 App Version & Updates</h2>
        <div className="settings-group" style={{ marginBottom: '12px' }}>
          <p style={{ margin: '0 0 6px 0', fontSize: '0.95rem', fontWeight: 600 }}>
            StudyHub LUANAR v{versionInfo.versionName}
          </p>
          <p className="text-muted" style={{ fontSize: '0.8rem', margin: 0 }}>
            Build Code: {versionInfo.versionCode} • {updateService.isAndroid() ? 'Android Native Edition' : 'Web / Browser'}
          </p>
        </div>

        {updateStatusText && (
          <div style={{
            padding: '10px 14px',
            borderRadius: '10px',
            marginBottom: '12px',
            fontSize: '0.85rem',
            background: updateStatusText.includes('⚠️') ? '#fee2e2' : '#d1fae5',
            color: updateStatusText.includes('⚠️') ? '#991b1b' : '#065f46',
            fontWeight: 500,
          }}>
            {updateStatusText}
          </div>
        )}

        <button
          className="btn btn-primary"
          onClick={handleManualUpdateCheck}
          disabled={isCheckingUpdate}
        >
          <i className={`fas ${isCheckingUpdate ? 'fa-spinner fa-spin' : 'fa-sync-alt'}`}></i>
          {' '}{isCheckingUpdate ? 'Checking for updates…' : 'Check for Updates'}
        </button>
        <p className="field-note" style={{ marginTop: '8px' }}>
          Checks directly with the official StudyHub release server for improvements and security fixes.
        </p>
      </div>

      <div className="settings-card">
        <h2>🔐 Account</h2>
        <button className="btn btn-danger" onClick={handleLogout}>
          <i className="fas fa-sign-out-alt"></i> Log Out
        </button>
      </div>

      <div className="settings-footer">
        <p className="text-muted">StudyHub v{versionInfo.versionName} • Made with ❤️ for LUANAR</p>
      </div>

      <UpdateModal
        isOpen={modalOpen}
        updateInfo={availableUpdate}
        currentVersion={versionInfo}
        onClose={() => setModalOpen(false)}
        onDismiss={() => setModalOpen(false)}
      />
    </div>
  );
};

export default Settings;