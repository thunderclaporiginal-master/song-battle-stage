import { lazy, Suspense, useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight,
  BadgeCheck,
  Check,
  CreditCard,
  Crown,
  Edit3,
  ExternalLink,
  Flame,
  Globe2,
  Headphones,
  Lock,
  LogOut,
  Mic2,
  Save,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Star,
  Swords,
  Trophy,
  Camera,
  Trash2,
  UploadCloud,
  User as UserIcon,
  UserCheck,
  UserPlus,
  Users,
  X,
} from '../components/icons';
import { api, errorMessage, formatCents } from '../api';
import { useAuth } from '../auth';
import { goToCheckout, isLocalTestMode, ManageSubscriptionButton, PayLegalLinks, usePaymentMode } from '../payments';
import ShareMenu from '../components/ShareMenu';
import SongCover from '../components/SongCover';
import type { Profile, Song } from '../types';
import { CATEGORY_META } from '../types';

const TEST_CARD = '4242 4242 4242 4242';

const TeamTools = lazy(() => import('./Admin'));

export default function ProfilePage() {
  const params = useParams();
  const navigate = useNavigate();
  const { user, loading: authLoading, refresh, setUser, logout } = useAuth();
  const targetParam = params.userId ? Number(params.userId) : null;
  const targetId = targetParam ?? user?.id ?? null;
  const isOwn = !!user && targetId === user.id;
  const isAdmin = user?.role === 'admin';

  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [bio, setBio] = useState('');
  const [tagline, setTagline] = useState('');
  const [accentEdit, setAccentEdit] = useState('#f5b942');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [switchBusy, setSwitchBusy] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [challengeOpen, setChallengeOpen] = useState(false);
  const [streakSaveBusy, setStreakSaveBusy] = useState(false);
  const [streakSaveNotice, setStreakSaveNotice] = useState('');
  const [streakSaveError, setStreakSaveError] = useState('');
  const [mySongs, setMySongs] = useState<Song[]>([]);
  const [challengeSongId, setChallengeSongId] = useState('');
  const [challengeTargetSongId, setChallengeTargetSongId] = useState('');
  const [challengeMessage, setChallengeMessage] = useState('');
  const [challengeBusy, setChallengeBusy] = useState(false);
  const [challengeError, setChallengeError] = useState('');
  const [challengeResult, setChallengeResult] = useState('');
  const [storeData, setStoreData] = useState<any>(null);
  const paymentMode = usePaymentMode();
  const localTest = isLocalTestMode(paymentMode);
  const livePayments = paymentMode === 'live';
  const [storeCard, setStoreCard] = useState(TEST_CARD);
  const [storeBusy, setStoreBusy] = useState('');
  const [storeError, setStoreError] = useState('');
  const [storeNotice, setStoreNotice] = useState('');
  const [priceInputs, setPriceInputs] = useState<Record<number, string>>({});
  const [pwOpen, setPwOpen] = useState(false);
  const [deleteSongOpen, setDeleteSongOpen] = useState(false);
  const [deleteSongId, setDeleteSongId] = useState<number | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [newPw2, setNewPw2] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState('');
  const [pwDone, setPwDone] = useState('');

  const savePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwError('');
    setPwDone('');
    if (!curPw) {
      setPwError('Enter your current password.');
      return;
    }
    if (newPw.length < 8) {
      setPwError('New password must be at least 8 characters.');
      return;
    }
    if (newPw !== newPw2) {
      setPwError('The two new passwords do not match.');
      return;
    }
    setPwBusy(true);
    try {
      const res = await api<{ message: string }>('/api/auth/change-password', { body: { currentPassword: curPw, newPassword: newPw } });
      setPwDone(res.message);
      setCurPw('');
      setNewPw('');
      setNewPw2('');
    } catch (err) {
      setPwError(errorMessage(err));
    } finally {
      setPwBusy(false);
    }
  };

  const loadStore = useCallback(async () => {
    if (!user || user.role === 'fan' || user.role === 'admin') return;
    try {
      const res = await api<any>('/api/store');
      setStoreData(res);
      setPriceInputs(Object.fromEntries((res.songs || []).map((s: any) => [s.songId, ((s.priceCents || 500) / 100).toFixed(2)])));
    } catch {
      // Store panel is optional on the profile.
    }
  }, [user]);

  const subscribeStore = async () => {
    setStoreBusy('subscribe');
    setStoreError('');
    setStoreNotice('');
    try {
      const res = await api<{ message: string; checkoutUrl?: string }>('/api/store/subscribe', {
        body: { ...(isLocalTestMode(paymentMode) ? { cardNumber: storeCard } : {}) },
      });
      if (goToCheckout(res)) return;
      setStoreNotice(res.message);
      await refresh();
      await loadStore();
      await load();
    } catch (err) {
      setStoreError(errorMessage(err));
    } finally {
      setStoreBusy('');
    }
  };

  const startPayoutSetup = async () => {
    setStoreBusy('payout');
    setStoreError('');
    setStoreNotice('');
    try {
      const res = await api<{ url: string }>('/api/store/payouts/setup', { body: {} });
      navigate(res.url);
    } catch (err) {
      setStoreError(errorMessage(err));
    } finally {
      setStoreBusy('');
    }
  };

  const setListing = async (songId: number, listed: boolean) => {
    setStoreBusy(`song-${songId}`);
    setStoreError('');
    setStoreNotice('');
    try {
      const dollars = Number(priceInputs[songId]);
      const priceCents = Number.isFinite(dollars) ? Math.round(dollars * 100) : 500;
      const res = await api<{ message: string }>(`/api/store/songs/${songId}/listing`, { body: { listed, priceCents } });
      setStoreNotice(res.message);
      await loadStore();
      await load();
    } catch (err) {
      setStoreError(errorMessage(err));
    } finally {
      setStoreBusy('');
    }
  };

  const load = useCallback(async () => {
    if (!targetId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await api<{ profile: Profile }>(`/api/users/${targetId}`);
      setProfile(res.profile);
      setName(res.profile.name);
      setBio(res.profile.bio || '');
      setTagline(res.profile.tagline || '');
      setAccentEdit(res.profile.accentColor || '#f5b942');
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [targetId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (isOwn && user && user.role !== 'fan' && user.role !== 'admin') loadStore();
  }, [isOwn, user, loadStore]);

  const deleteSong = async (songId: number) => {
    setDeleteBusy(true);
    setDeleteError('');
    try {
      await api(`/api/songs/${songId}`, { method: 'DELETE' });
      setDeleteSongId(null);
      await load();
      if (isOwn && user && user.role !== 'fan' && user.role !== 'admin') await loadStore();
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeleteBusy(false);
    }
  };

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveError('');
    try {
      const body: Record<string, any> = { name: name.trim(), bio: bio.trim() };
      if (p?.isPro) {
        body.tagline = tagline.trim();
        body.accentColor = accentEdit;
      }
      await api('/api/me', { method: 'PATCH', body });
      await refresh();
      await load();
      setEditing(false);
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const becomeCreator = async () => {
    setSwitchBusy(true);
    try {
      const res = await api<{ user: any }>('/api/me/become-creator', { body: {} });
      setUser(res.user);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSwitchBusy(false);
    }
  };

  const uploadPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoBusy(true);
    setPhotoError('');
    try {
      const form = new FormData();
      form.append('avatar', file);
      const res = await api<{ user: any }>('/api/auth/avatar', { method: 'POST', body: form });
      setUser(res.user);
      await refresh();
      await load();
    } catch (err) {
      setPhotoError(errorMessage(err));
    } finally {
      setPhotoBusy(false);
      e.target.value = '';
    }
  };

  const saveStreak = async () => {
    setStreakSaveBusy(true);
    setStreakSaveNotice('');
    setStreakSaveError('');
    try {
      const res = await api<{ message: string }>('/api/me/streak/save', { body: {} });
      setStreakSaveNotice(res.message || 'Streak saved.');
      await refresh();
      await load();
    } catch (err) {
      setStreakSaveError(errorMessage(err));
    } finally {
      setStreakSaveBusy(false);
    }
  };

  const toggleFollow = async () => {
    if (!user) {
      navigate(`/login?next=${encodeURIComponent(`/u/${targetId}`)}`);
      return;
    }
    setFollowBusy(true);
    try {
      const res = await api<{ following: boolean; followers: number }>(`/api/users/${targetId}/follow`, { method: 'POST', body: {} });
      setProfile((prev) => (prev ? { ...prev, isFollowing: res.following, stats: { ...prev.stats, followers: res.followers } } : prev));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setFollowBusy(false);
    }
  };

  const openChallenge = async () => {
    if (!user) {
      navigate(`/login?next=${encodeURIComponent(`/u/${targetId}`)}`);
      return;
    }
    setChallengeOpen(true);
    setChallengeError('');
    setChallengeResult('');
    setChallengeMessage('');
    try {
      const res = await api<{ songs: Song[] }>('/api/songs?creatorId=me');
      const own = res.songs || [];
      setMySongs(own);
      setChallengeSongId(own[0] ? String(own[0].id) : '');
      setChallengeTargetSongId(profile?.songs[0] ? String(profile.songs[0].id) : '');
    } catch (err) {
      setChallengeError(errorMessage(err));
    }
  };

  const submitChallenge = async () => {
    if (!profile) return;
    if (!challengeSongId || !challengeTargetSongId) {
      setChallengeError('Pick one of your songs and one of their songs.');
      return;
    }
    setChallengeBusy(true);
    setChallengeError('');
    setChallengeResult('');
    try {
      await api('/api/challenges', {
        body: {
          challengedId: profile.id,
          challengerSongId: Number(challengeSongId),
          challengedSongId: Number(challengeTargetSongId),
          message: challengeMessage,
        },
      });
      setChallengeResult('Challenge sent. They can accept or decline in Challenges.');
      setChallengeMessage('');
    } catch (err) {
      setChallengeError(errorMessage(err));
    } finally {
      setChallengeBusy(false);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="container page-narrow song-state">
        <div className="card gate-card">
          <Sparkles className="spin-slow" size={28} />
          <h1 className="display">LOADING THE STAGE PROFILE…</h1>
        </div>
      </div>
    );
  }

  if (!targetId) {
    return (
      <div className="container page-narrow upload-gate">
        <div className="card gate-card">
          <span className="gate-icon">
            <Lock size={26} />
          </span>
          <span className="section-kicker">Your stage</span>
          <h1 className="display">LOG IN TO SEE YOUR STAGE</h1>
          <p>Track your points, songs, win record, and battle history. One account, one vote, every battle.</p>
          <div className="gate-actions">
            <Link to="/login?next=%2Fme" className="btn btn-gold btn-lg">
              Log in
            </Link>
            <Link to="/register" className="btn btn-outline btn-lg">
              Create account
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="container page-narrow not-found">
        <UserIcon size={40} />
        <span className="section-kicker">Profile unavailable</span>
        <h1 className="display">WE COULD NOT FIND THAT PROFILE</h1>
        <p>{error || 'This account may not exist.'}</p>
        <Link to="/" className="btn btn-gold">
          Back to the stage
        </Link>
      </div>
    );
  }

  const p = profile;
  const accent = p.accentColor || '#f5b942';
  const roleLabel = p.role === 'admin' ? 'Stage Admin' : p.role === 'creator' ? 'Creator' : 'Fan';
  const winRate = p.stats.wins + p.stats.losses > 0 ? Math.round((p.stats.wins / (p.stats.wins + p.stats.losses)) * 100) : 0;

  return (
    <div className="profile-page">
      <div className="profile-banner" style={{ ['--accent' as any]: accent }} aria-hidden="true" />
      <div className="container profile-layout">
        <div className="profile-head card">
          <div className="profile-avatar" style={{ background: `linear-gradient(135deg, ${accent}, #2a1535)` }}>
            {p.avatarUrl ? <img src={p.avatarUrl} alt={`${p.name} profile photo`} /> : p.name.slice(0, 1).toUpperCase()}
          </div>
          <div className="profile-head-info">
            <div className="tag-row">
              <span className="genre-tag">{roleLabel}</span>
              {(p.isPro ?? p.publicBadges?.pro) && (
                <span className="mini-badge gold">
                  <BadgeCheck size={12} /> CREATOR PRO
                </span>
              )}
              {(p.hasFanPass ?? p.publicBadges?.pass) && (
                <span className="mini-badge cyan">
                  <Star size={12} /> FAN PASS
                </span>
              )}
              {p.beltUntil && (
                <span className="mini-badge gold">
                  <Crown size={12} /> CHAMPION BELT
                </span>
              )}
            </div>
            <h1 className="display profile-name">{p.name}</h1>
            <p className="profile-handle">
              @{p.handle} · Joined {new Date(p.createdAt).toLocaleDateString([], { month: 'short', year: 'numeric' })}
            </p>
            {!!p.tagline && <p className="profile-tagline">“{p.tagline}”</p>}
            {!editing && <p className="profile-bio">{p.bio || (isOwn ? 'Add a short bio so the crowd knows your sound.' : 'No bio yet.')}</p>}

            {editing ? (
              <form className="profile-edit" onSubmit={saveProfile}>
                <label className="field">
                  <span>Display name</span>
                  <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} minLength={2} required />
                </label>
                <label className="field">
                  <span>Bio</span>
                  <textarea rows={3} value={bio} onChange={(e) => setBio(e.target.value)} maxLength={280} placeholder="Tell the crowd about your sound." />
                  <small className="field-hint">{bio.length}/280</small>
                </label>
                {p.isPro ? (
                  <div className="profile-pro-fields">
                    <span className="mini-badge gold">
                      <BadgeCheck size={12} /> CREATOR PRO · CUSTOM PROFILE
                    </span>
                    <label className="field">
                      <span>Profile tagline</span>
                      <input type="text" value={tagline} onChange={(e) => setTagline(e.target.value)} maxLength={80} placeholder="One line about your sound." />
                      <small className="field-hint">{tagline.length}/80</small>
                    </label>
                    <label className="field profile-color-field">
                      <span>Profile color</span>
                      <input type="color" value={accentEdit} onChange={(e) => setAccentEdit(e.target.value)} aria-label="Profile color" />
                      <small className="field-hint">{accentEdit}</small>
                    </label>
                  </div>
                ) : (
                  <p className="muted small">
                    Custom profile color and tagline are Creator Pro features.{' '}
                    <Link to="/pro" className="text-link">
                      See Creator Pro
                    </Link>
                  </p>
                )}
                {saveError && (
                  <div className="form-error" role="alert">
                    {saveError}
                  </div>
                )}
                <div className="profile-edit-actions">
                  <button type="submit" className="btn btn-gold" disabled={saving}>
                    <Save size={16} /> {saving ? 'Saving…' : 'Save profile'}
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => setEditing(false)}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div className="profile-actions">
                {isOwn ? (
                  <>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
                      <Edit3 size={15} /> Edit profile
                    </button>
                    <label className="btn btn-ghost btn-sm" style={{ cursor: photoBusy ? 'wait' : 'pointer' }}>
                      <Camera size={15} /> {photoBusy ? 'Uploading…' : p.avatarUrl ? 'Change photo' : 'Add photo'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={uploadPhoto}
                        disabled={photoBusy}
                        style={{ display: 'none' }}
                      />
                    </label>
                    {photoError && (
                      <span className="form-error" role="alert">
                        {photoError}
                      </span>
                    )}
                    {!isAdmin && (p.role === 'creator' || p.role === 'admin') && (
                      <Link to="/upload" className="btn btn-gold btn-sm">
                        <UploadCloud size={16} /> Upload a song
                      </Link>
                    )}
                    {(p.role === 'creator' || p.role === 'admin') && p.songs.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setDeleteError('');
                          setDeleteSongId(null);
                          setDeleteSongOpen((v) => !v);
                        }}
                      >
                        <Trash2 size={15} /> Delete song
                      </button>
                    )}
                    {p.role === 'fan' && (
                      <button type="button" className="btn btn-gold btn-sm" onClick={becomeCreator} disabled={switchBusy}>
                        <Mic2 size={16} /> {switchBusy ? 'Switching…' : 'Become a creator'}
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPwOpen((v) => !v)}>
                      <Lock size={15} /> {pwOpen ? 'Hide password form' : 'Change password'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        logout();
                        navigate('/');
                      }}
                    >
                      <LogOut size={15} /> Log out
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className={`btn btn-sm ${p.isFollowing ? 'btn-outline' : 'btn-ghost'}`} onClick={toggleFollow} disabled={followBusy}>
                      {p.isFollowing ? <UserCheck size={15} /> : <UserPlus size={15} />}
                      {followBusy ? 'Saving…' : p.isFollowing ? 'Following' : 'Follow'}
                    </button>
                    {user?.role !== 'admin' && (p.role === 'creator' || p.role === 'admin') && (
                      <button type="button" className="btn btn-red btn-sm" onClick={openChallenge}>
                        <Swords size={15} /> Challenge
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {isOwn && !editing && deleteSongOpen && (
              <div className="card profile-delete-panel">
                <span className="section-kicker">
                  <Trash2 size={14} /> Delete uploaded song
                </span>
                <p className="muted small">Choose a song to delete. It leaves the stage and your upload slot is free. Past battle history stays.</p>
                {p.songs.length === 0 ? (
                  <p className="muted small">You have no songs on stage.</p>
                ) : (
                  <div className="profile-delete-list">
                    {p.songs.map((s) =>
                      deleteSongId === s.id ? (
                        <div key={s.id} className="profile-delete-confirm">
                          <p>
                            <strong>Delete “{s.title}”?</strong>
                          </p>
                          <p className="muted small">It will be removed from the stage right away. This cannot be undone.</p>
                          {deleteError && (
                            <div className="form-error" role="alert">
                              {deleteError}
                            </div>
                          )}
                          <div className="report-actions">
                            <button type="button" className="btn btn-red btn-sm" onClick={() => deleteSong(s.id)} disabled={deleteBusy}>
                              {deleteBusy ? 'Deleting…' : 'Yes, delete song'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => {
                                setDeleteSongId(null);
                                setDeleteError('');
                              }}
                              disabled={deleteBusy}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div key={s.id} className="profile-delete-row">
                          <strong>{s.title}</strong>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              setDeleteError('');
                              setDeleteSongId(s.id);
                            }}
                          >
                            <Trash2 size={15} /> Delete
                          </button>
                        </div>
                      )
                    )}
                  </div>
                )}
                <div className="report-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setDeleteSongOpen(false);
                      setDeleteSongId(null);
                      setDeleteError('');
                    }}
                  >
                    Close
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {isOwn && p.role === 'admin' && user?.role === 'admin' && (
          <Suspense
            fallback={
              <div className="section song-state">
                <h2 className="display">LOADING SONG FACE-OFF TEAM…</h2>
              </div>
            }
          >
            <TeamTools embedded />
          </Suspense>
        )}

        {isOwn && pwOpen && (
          <div className="card aside-card profile-password-card">
            <span className="section-kicker">
              <Lock size={14} /> Password
            </span>
            <h3>Change your password</h3>
            {pwDone && (
              <div className="notice notice-good" role="status">
                <Check size={15} /> {pwDone}
              </div>
            )}
            <form className="auth-form" onSubmit={savePassword} noValidate>
              <label className="field">
                <span>Current password</span>
                <input type="password" value={curPw} onChange={(e) => setCurPw(e.target.value)} autoComplete="current-password" required />
              </label>
              <label className="field">
                <span>New password</span>
                <input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" minLength={8} required />
                <small className="field-hint">At least 8 characters.</small>
              </label>
              <label className="field">
                <span>Type the new password again</span>
                <input type="password" value={newPw2} onChange={(e) => setNewPw2(e.target.value)} autoComplete="new-password" minLength={8} required />
              </label>
              {pwError && (
                <div className="form-error" role="alert">
                  <span>{pwError}</span>
                </div>
              )}
              <button type="submit" className="btn btn-gold btn-block" disabled={pwBusy}>
                <Save size={16} /> {pwBusy ? 'Saving…' : 'Save new password'}
              </button>
            </form>
          </div>
        )}

        <div className="m3-profile-share">
          <ShareMenu targetType="profile" targetId={p.id} title={`${p.name} on Song Face-Off`} label="Share profile" />
        </div>

        <div className="profile-stats">
          <div className="stat-card card">
            <span className="stat-icon">
              <Trophy size={18} />
            </span>
            <strong>
              {p.stats.wins}–{p.stats.losses}
            </strong>
            <small>Win–loss record{winRate ? ` · ${winRate}% wins` : ''}</small>
          </div>
          <div className="stat-card card">
            <span className="stat-icon">
              <Flame size={18} />
            </span>
            <strong>
              {p.stats.streak > 0 ? `${p.stats.streak} ${p.stats.streakType === 'win' ? 'W' : 'L'}` : '-'}
            </strong>
            <small>{p.stats.streak > 0 ? `Current ${p.stats.streakType} streak` : 'No streak yet'}</small>
          </div>
          <div className="stat-card card">
            <span className="stat-icon">
              <Users size={18} />
            </span>
            <strong>{p.stats.followers}</strong>
            <small>Followers</small>
          </div>
          <div className="stat-card card">
            <span className="stat-icon">
              <Headphones size={18} />
            </span>
            <strong>{p.stats.songs}</strong>
            <small>Active song{p.stats.songs === 1 ? '' : 's'}</small>
          </div>
          <div className="stat-card card">
            <span className="stat-icon">
              <Sparkles size={18} />
            </span>
            <strong>{p.points}</strong>
            <small>Battle points</small>
          </div>
          {p.role !== 'fan' && typeof p.stats.earningsCents === 'number' && (
            <div className="stat-card card">
              <span className="stat-icon">
                <Crown size={18} />
              </span>
              <strong>{formatCents(p.stats.earningsCents)}</strong>
              <small>Lifetime creator earnings</small>
            </div>
          )}
        </div>

        {p.rewards && (
          <section className="card rw-card" aria-label="Fan rewards">
            <div className="rw-head">
              <div>
                <span className="section-kicker">
                  <Sparkles size={14} /> Fan rewards
                </span>
                <h2 className="display">STREAK, POINTS &amp; BADGES</h2>
              </div>
              <div className="rw-chips">
                <span className="rw-chip flame">
                  <Flame size={14} /> <strong>{p.rewards.streak}</strong> day streak
                </span>
                <span className="rw-chip">
                  Best: {p.rewards.streakBest} day{p.rewards.streakBest === 1 ? '' : 's'}
                </span>
              </div>
            </div>
            <div className="rw-stats">
              <div>
                <strong>{p.rewards.votesCast}</strong>
                <small>Votes cast</small>
              </div>
              <div>
                <strong>{p.rewards.correctCalls}/{p.rewards.predictionsTotal ?? 0}</strong>
                <small>Called it</small>
              </div>
              <div>
                <strong>{p.rewards.accuracy}%</strong>
                <small>Call accuracy</small>
              </div>
              <div>
                <strong>{p.rewards.callStreak ?? 0}</strong>
                <small>Call streak</small>
              </div>
              <div>
                <strong>{p.rewards.points}</strong>
                <small>Points</small>
              </div>
            </div>
            <p className="rw-note">Vote each day to keep your streak. Rewards mark fan activity only. They never change votes or results.</p>
            {isOwn && p.rewards.canSaveStreak && (
              <div className="rw-save-row">
                <button type="button" className="btn btn-gold btn-sm" onClick={saveStreak} disabled={streakSaveBusy}>
                  <Flame size={15} /> {streakSaveBusy ? 'Saving…' : `Save my ${p.rewards.savableStreak || 0}-day streak free`}
                </button>
                <small className="muted">One free save each week after you miss a day.</small>
              </div>
            )}
            {streakSaveNotice && (
              <div className="notice notice-good" role="status">
                {streakSaveNotice}
              </div>
            )}
            {streakSaveError && (
              <div className="form-error" role="alert">
                {streakSaveError}
              </div>
            )}
            <div className="rw-badges">
              {p.rewards.badges.map((b) => (
                <div key={b.key} className={`rw-badge ${b.earned ? 'earned' : 'locked'}`} title={b.blurb}>
                  <span className="rw-badge-icon" aria-hidden="true">
                    {b.earned ? b.icon : <Lock size={18} />}
                  </span>
                  <span className="rw-badge-text">
                    <strong>{b.name}</strong>
                    <small>
                      {b.earned
                        ? b.earnedAt
                          ? `Earned ${new Date(b.earnedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}`
                          : 'Earned'
                        : b.blurb}
                    </small>
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        <div className="profile-body">
          <section className="profile-main">
            {p.store && p.store.active !== false && p.store.items.length > 0 && (
              <div className="card m3-store-public">
                <span className="section-kicker">
                  <ShoppingBag size={14} /> Artist Store
                </span>
                <h2 className="display">SONGS FOR SALE</h2>
                <p className="muted small">Buy a song direct from the artist. The artist keeps the sale minus payment processor fees. No platform cut.</p>
                <div className="m3-store-items">
                  {p.store.items.map((item) => (
                    <Link key={item.songId} to={`/song/${item.songId}`} className="m3-store-item">
                      <SongCover coverUrl={item.coverUrl} title={item.title} genre={item.genre} size="sm" />
                      <span className="m3-store-item-info">
                        <strong>{item.title}</strong>
                        <small>{item.genre}</small>
                      </span>
                      <span className="m3-store-price">{formatCents(item.priceCents)}</span>
                      <span className="m3-store-owned">{item.owned ? 'Owned' : 'View & buy'} <ArrowRight size={14} /></span>
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {isOwn && p.role !== 'fan' && user?.role !== 'admin' && (
              <div className="card m3-store-panel">
                <span className="section-kicker">
                  <ShoppingBag size={14} /> Artist Store add-on
                </span>
                <h2 className="display">YOUR ARTIST STORE</h2>
                <p className="muted small">
                  Sell your own songs on your profile for {formatCents(storeData?.priceCents ?? 499)} a month. You keep the sale money minus payment processor fees. No platform cut. You own your songs.
                  {livePayments
                    ? ' Song sales go to your wallet and follow the wallet payout process.'
                    : ' Payouts and receipts are simulated in test mode only. No real money moves. No bank details are stored in this app.'}
                </p>
                {storeNotice && (
                  <div className="notice notice-good" role="status">
                    {storeNotice}
                  </div>
                )}
                {storeError && (
                  <div className="form-error" role="alert">
                    {storeError}
                  </div>
                )}
                {!storeData?.active ? (
                  <div className="m3-store-subscribe">
                    {localTest ? (
                      <>
                        <label className="field">
                          <span>Test card for {formatCents(storeData?.priceCents ?? 499)} / month</span>
                          <input value={storeCard} onChange={(e) => setStoreCard(e.target.value)} inputMode="numeric" autoComplete="off" />
                        </label>
                        <p className="field-hint">4242 4242 4242 4242 pays. 4000 0000 0000 0002 tests a failed payment.</p>
                      </>
                    ) : (
                      <p className="field-hint">Secure checkout by Stripe. Cards are never stored on Song Face-Off.</p>
                    )}
                    <button type="button" className="btn btn-gold btn-block" onClick={subscribeStore} disabled={!!storeBusy}>
                      <CreditCard size={16} /> {storeBusy === 'subscribe' ? 'Processing…' : `Add Artist Store · ${formatCents(storeData?.priceCents ?? 499)} / month`}
                    </button>
                    <PayLegalLinks />
                  </div>
                ) : (
                  <>
                    <div className="notice notice-good">
                      <Check size={15} /> Artist Store is active{storeData.until ? ` until ${new Date(storeData.until).toLocaleDateString()}` : ''}. Receipt is in your wallet.
                    </div>
                    <div className="m3-plan-actions">
                      <ManageSubscriptionButton returnTo="/me" />
                    </div>
                    <div className="m3-payout-box">
                      <strong>Payouts</strong>
                      {livePayments ? (
                        <>
                          <p className="field-hint">
                            Artist Store sales go to your wallet. Request a payout from the Payouts tab on your wallet. The stage team sends payouts by PayPal or Cash App and records the transfer reference.
                          </p>
                          <Link to="/wallet" className="btn btn-gold btn-sm">
                            Open wallet payouts
                          </Link>
                        </>
                      ) : storeData.processor?.connected && storeData.processor?.payoutsEnabled ? (
                        <>
                          <p className="field-hint">
                            Test mode only. Connected on the test processor page · account {storeData.processor.accountId} · simulated automatic payouts are on. Payment processor fee: {storeData.processor.feePct}% + {formatCents(storeData.processor.feeFixedCents)} per sale. No bank details are stored here. No real money moves.
                          </p>
                          <button type="button" className="btn btn-outline btn-sm" onClick={startPayoutSetup} disabled={!!storeBusy}>
                            <ExternalLink size={14} /> Open test payout page again
                          </button>
                        </>
                      ) : (
                        <>
                          <p className="field-hint">Test mode only. Payout setup opens a simulated processor page. No real money moves. The app stores only the test processor account id, never bank details.</p>
                          <button type="button" className="btn btn-gold btn-sm" onClick={startPayoutSetup} disabled={!!storeBusy}>
                            <ExternalLink size={15} /> {storeBusy === 'payout' ? 'Opening…' : 'Set up test payouts'}
                          </button>
                        </>
                      )}
                    </div>
                    <div className="m3-store-totals">
                      <span><strong>{formatCents(storeData.totals?.grossCents || 0)}</strong><small>Song sales</small></span>
                      <span><strong>{formatCents(storeData.totals?.processorFeeCents || 0)}</strong><small>Processor fees</small></span>
                      <span><strong>{formatCents(storeData.totals?.artistNetCents || 0)}</strong><small>You keep</small></span>
                      <span><strong>{formatCents(storeData.totals?.platformCutCents || 0)}</strong><small>Platform cut</small></span>
                    </div>
                    <h3 className="m3-store-subhead">Your songs</h3>
                    {(storeData.songs || []).length === 0 ? (
                      <p className="field-hint">Upload an active song first. Then list it here with a price.</p>
                    ) : (
                      <div className="m3-store-manage-list">
                        {(storeData.songs || []).map((s: any) => (
                          <div key={s.songId} className="m3-store-manage-row">
                            <div className="m3-store-manage-head">
                              <strong>{s.title}</strong>
                              <small>{s.genre} · {s.salesCount} sale{s.salesCount === 1 ? '' : 's'} · {formatCents(s.salesCents)} kept</small>
                            </div>
                            <div className="m3-store-manage-controls">
                              <label className="field m3-price-field">
                                <span>Price (USD)</span>
                                <input
                                  value={priceInputs[s.songId] ?? '5.00'}
                                  onChange={(e) => setPriceInputs((prev) => ({ ...prev, [s.songId]: e.target.value }))}
                                  inputMode="decimal"
                                  disabled={storeBusy === `song-${s.songId}`}
                                />
                              </label>
                              <button
                                type="button"
                                className={`btn btn-sm ${s.listed ? 'btn-outline' : 'btn-gold'}`}
                                onClick={() => setListing(s.songId, !s.listed)}
                                disabled={storeBusy === `song-${s.songId}`}
                              >
                                {storeBusy === `song-${s.songId}` ? 'Saving…' : s.listed ? 'Remove from sale' : 'List for sale'}
                              </button>
                            </div>
                            {s.listed && (
                              <small className="m3-listed-note">For sale at {formatCents(s.priceCents || 0)} · <Link to={`/song/${s.songId}`} className="text-link">Open song page</Link></small>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    {(storeData.sales || []).length > 0 && (
                      <>
                        <h3 className="m3-store-subhead">{livePayments ? 'Recent sales and wallet payouts' : 'Recent sales and test payouts'}</h3>
                        <div className="m3-sales-list">
                          {storeData.sales.slice(0, 5).map((sale: any) => (
                            <div key={sale.id} className="m3-sale-row">
                              <span><strong>{sale.songTitle}</strong> · {sale.buyerName}</span>
                              <small>{formatCents(sale.priceCents)} price · {formatCents(sale.processorFeeCents)} processor fee · {formatCents(sale.artistNetCents)} paid out</small>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="section-head compact">
              <div>
                <span className="section-kicker">
                  <Mic2 size={14} /> {p.role === 'fan' ? 'Fan account' : 'Songs on stage'}
                </span>
                <h2 className="display section-title">{p.role === 'fan' ? 'THE CROWD' : 'DISCOGRAPHY'}</h2>
              </div>
            </div>

            {p.songs.length > 0 ? (
              <div className="profile-songs">
                {p.songs.map((s) => {
                  const meta = s.category ? CATEGORY_META[s.category] : null;
                  const total = (s.wins || 0) + (s.losses || 0);
                  return (
                    <Link key={s.id} to={`/song/${s.id}`} className="profile-song card card-hover">
                      <SongCover coverUrl={s.coverUrl} title={s.title} genre={s.genre} size="sm" />
                      <div className="profile-song-info">
                        <strong>{s.title}</strong>
                        <div className="tag-row">
                          <span className="genre-tag">{s.genre}</span>
                          {s.category && meta && (
                            <span className="category-pill tiny" style={{ ['--cat' as any]: meta.color }}>
                              {s.category}
                            </span>
                          )}
                          {s.openGenre && (
                            <span className="open-genre-tag">
                              <Globe2 size={11} /> Open Genre
                            </span>
                          )}
                          {s.explicit && <span className="explicit-tag">E</span>}
                        </div>
                        <small>
                          {s.wins || 0}W–{s.losses || 0}L{total ? ` · ${Math.round(((s.wins || 0) / total) * 100)}% wins` : ' · new'} · {s.plays || 0} play{s.plays === 1 ? '' : 's'}
                        </small>
                      </div>
                      <ArrowRight size={18} />
                    </Link>
                  );
                })}
              </div>
            ) : p.role === 'fan' ? (
              <div className="empty-state card">
                <Star size={28} />
                <h3>{isOwn ? 'You’re here for the music. We like that.' : 'This fan is here for the music.'}</h3>
                <p>
                  {isOwn
                    ? 'Listen to blind battles, vote after 20 seconds on each song, chat live, and predict winners. Want to upload? Switch to a creator account any time.'
                    : 'Fan accounts listen, vote, chat, and predict. They do not have public songs.'}
                </p>
                <Link to="/#live-battles" className="btn btn-gold">
                  <Headphones size={17} /> Find a live battle
                </Link>
              </div>
            ) : (
              <div className="empty-state card">
                <Mic2 size={28} />
                <h3>No songs on stage yet</h3>
                <p>{isOwn ? 'Upload your first track and enter a blind battle. The crowd is waiting.' : 'This creator has not uploaded a song yet.'}</p>
                {isOwn && !isAdmin && (
                  <Link to="/upload" className="btn btn-gold">
                    <UploadCloud size={17} /> Upload a song
                  </Link>
                )}
              </div>
            )}
          </section>

          <aside className="profile-aside">
            <div className="card aside-card">
              <span className="section-kicker">
                <Sparkles size={14} /> Battle points
              </span>
              <h3>{p.voterPoints} voter points</h3>
              <p>Earn points by voting and calling winners.</p>
              <div className="mini-stat-row">
                <span>
                  <strong>{p.bestEarCorrect}</strong>
                  <small>Best Ear calls</small>
                </span>
                <span>
                  <strong>{p.bestEarPoints}</strong>
                  <small>Best Ear points</small>
                </span>
              </div>
            </div>
            <div className="card aside-card">
              <span className="section-kicker">
                <Trophy size={14} /> Hall of Fame
              </span>
              <h3>{p.stats.championTitles} title{p.stats.championTitles === 1 ? '' : 's'}</h3>
              <p>Daily Champions and tournament champions take a place in the Hall of Fame. Daily winners take the belt. Tournament winners earn the Champion title and the Tournament Champion badge.</p>
              {p.beltUntil ? (
                <div className="notice notice-gold">
                  <Crown size={15} /> Current champion belt holder
                </div>
              ) : (
                <Link to="/#live-battles" className="text-link">
                  Watch the Daily Champion battle <ArrowRight size={14} />
                </Link>
              )}
            </div>
            {isOwn && (
              <div className="card aside-card m3-quick-links">
                <span className="section-kicker">
                  <Sparkles size={14} /> Your money on the stage
                </span>
                <Link to="/wallet" className="text-link">
                  Wallet, tips, payouts, receipts <ArrowRight size={14} />
                </Link>
                <Link to="/pro" className="text-link">
                  Creator Pro and analytics <ArrowRight size={14} />
                </Link>
                <Link to="/tournaments" className="text-link">
                  Weekend tournament <ArrowRight size={14} />
                </Link>
                <small className="muted">Money never buys votes or wins.</small>
              </div>
            )}
          </aside>
        </div>
      </div>

      {challengeOpen && !isOwn && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`Challenge ${p.name}`} onClick={() => setChallengeOpen(false)}>
          <div className="card modal-card challenge-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="section-kicker">
                  <Swords size={14} /> Send a challenge
                </span>
                <h3 className="display">CALL OUT {p.name.toUpperCase()}</h3>
              </div>
              <button type="button" className="icon-btn" onClick={() => setChallengeOpen(false)} aria-label="Close challenge form">
                <X size={20} />
              </button>
            </div>
            {challengeResult ? (
              <div className="challenge-sent-box">
                <div className="notice notice-good" role="status">
                  <Check size={16} /> {challengeResult}
                </div>
                <p className="muted small">Genre rule: same genre is always allowed. Different genres need Open Genre chosen by both songs.</p>
                <div className="modal-actions">
                  <Link to="/challenges" className="btn btn-gold">
                    View challenges <ArrowRight size={16} />
                  </Link>
                  <button type="button" className="btn btn-ghost" onClick={() => setChallengeOpen(false)}>
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <div className="challenge-form">
                <label className="field">
                  <span>Your song</span>
                  <select value={challengeSongId} onChange={(e) => setChallengeSongId(e.target.value)}>
                    {mySongs.length === 0 && <option value="">You need an active song first</option>}
                    {mySongs.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title} · {s.genre} · {s.category}
                        {s.openGenre ? ' · Open Genre' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>{p.name}&apos;s song</span>
                  <select value={challengeTargetSongId} onChange={(e) => setChallengeTargetSongId(e.target.value)}>
                    {p.songs.length === 0 && <option value="">No active songs to challenge</option>}
                    {p.songs.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title} · {s.genre} · {s.category}
                        {s.openGenre ? ' · Open Genre' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Message <em>optional</em></span>
                  <input
                    type="text"
                    value={challengeMessage}
                    onChange={(e) => setChallengeMessage(e.target.value)}
                    maxLength={240}
                    placeholder="Say something before the battle."
                  />
                </label>
                <p className="muted small">
                  Same genre battles by default. Cross-genre is allowed only when both songs have Open Genre turned on. What-cha-Wanna-call-it battles
                  What-cha-Wanna-call-it by default.
                </p>
                {challengeError && (
                  <div className="form-error" role="alert">
                    {challengeError}
                  </div>
                )}
                <div className="modal-actions">
                  <button
                    type="button"
                    className="btn btn-gold"
                    onClick={submitChallenge}
                    disabled={challengeBusy || !challengeSongId || !challengeTargetSongId}
                  >
                    <Swords size={16} /> {challengeBusy ? 'Sending…' : 'Send challenge'}
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => setChallengeOpen(false)}>
                    Cancel
                  </button>
                </div>
                {!isAdmin && mySongs.length === 0 && (
                  <p className="muted small">
                    Upload a song first to challenge another creator. <Link to="/upload" className="text-link">Upload</Link>
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
