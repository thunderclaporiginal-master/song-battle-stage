import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowRight,
  Bell,
  BellRing,
  CalendarDays,
  Check,
  Clock,
  Download,
  Mail,
  Radio,
  RefreshCw,
  Smartphone,
  Sparkles,
  Trophy,
  Volume2,
} from '../components/icons';
import { api, countdown, errorMessage } from '../api';
import SiteShareButton from '../components/SiteShareButton';
import PageArt from '../components/PageArt';
import VoteRuleBox from '../components/VoteRuleBox';
import { useAuth } from '../auth';
import {
  canInstall,
  disablePushNotices,
  enablePushNotices,
  getPushState,
  isStandalone,
  onInstallChange,
  promptInstall,
  pushSupported,
} from '../pwa';

interface LiveBattle {
  id: number;
  title: string;
  mode: string;
  genre: string | null;
  href: string;
  startsAt: string;
  endsAt: string;
  isFeatured: boolean;
  isRoom: boolean;
  roomName: string | null;
  isTournament: boolean;
  label: string;
}

interface LiveNight {
  id: number;
  number: number;
  roomId: number;
  roomName: string;
  roomSlug: string;
  tagline: string;
  accentColor: string;
  entriesCount: number;
  startedAt: string;
  href: string;
  championTitle: string | null;
}

interface Upcoming {
  kind: string;
  id: number;
  name: string;
  startsAt: string;
  status: string;
  genre: string | null;
  entryFeeCents: number;
  prizeCents: number;
  prizeFunder: string;
  entriesCount: number;
  maxEntries: number;
  href: string;
}

interface RecentWinner {
  id: number;
  battleTitle: string;
  winnerTitle: string | null;
  winnerArtist: string | null;
  finishedAt: string;
  href: string;
}

interface CalendarData {
  now: string;
  theme: { key: string; title: string; description: string; weekStart: string; weekEnd: string | null } | null;
  liveBattles: LiveBattle[];
  liveNights: LiveNight[];
  dailyNightsLive: Array<{ genre: string; battleId: number; title: string; endsAt: string; href: string }>;
  upcoming: Upcoming[];
  recentWinners: RecentWinner[];
  counts: { liveBattles: number; liveNights: number; upcoming: number };
}

interface NoticeStatus {
  push: boolean;
  email: boolean;
  emailAddress: string;
  devices: number;
  vapidPublicKey: string;
  emailConfigured: boolean;
  alerts?: { creatorStarted: boolean; creatorEnded: boolean; followLive: boolean; dailyLive: boolean };
}

function localTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  } catch {
    return iso;
  }
}

function todayLabel(): string {
  return new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
}

export default function Tonight() {
  const { user } = useAuth();
  const [cal, setCal] = useState<CalendarData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [notice, setNotice] = useState<NoticeStatus | null>(null);
  const [pushState, setPushState] = useState<{ supported: boolean; permission: string; subscribed: boolean; endpoint: string }>({ supported: false, permission: 'unsupported', subscribed: false, endpoint: '' });
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [msgBad, setMsgBad] = useState(false);
  const [installable, setInstallable] = useState(canInstall());
  const location = useLocation();

  // The install links use /tonight#notices. Scroll after the calendar loads so the card is in place.
  useEffect(() => {
    if (location.hash !== '#notices' || !cal) return;
    const t = window.setTimeout(() => document.getElementById('notices')?.scrollIntoView({ block: 'start' }), 120);
    return () => window.clearTimeout(t);
  }, [location.hash, cal]);

  const loadCalendar = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await api<CalendarData>('/api/calendar/tonight');
      setCal(res);
      setError('');
    } catch (err) {
      if (!quiet) setError(errorMessage(err));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  const loadNotices = useCallback(async () => {
    if (!user) {
      setNotice(null);
      setPushState(await getPushState());
      return;
    }
    try {
      const [status, ps] = await Promise.all([api<NoticeStatus>('/api/notices/status'), getPushState()]);
      setNotice(status);
      setPushState(ps);
    } catch {
      // Notice settings are non-critical; the calendar still works.
    }
  }, [user]);

  useEffect(() => {
    loadCalendar();
    loadNotices();
  }, [loadCalendar, loadNotices]);

  useEffect(() => {
    const t = window.setInterval(() => {
      loadCalendar(true);
      setTick((v) => v + 1);
    }, 15000);
    const t2 = window.setInterval(() => setTick((v) => v + 1), 1000);
    return () => {
      window.clearInterval(t);
      window.clearInterval(t2);
    };
  }, [loadCalendar]);

  useEffect(() => {
    return onInstallChange(() => setInstallable(canInstall()));
  }, []);

  const showMsg = (text: string, bad = false) => {
    setMsg(text);
    setMsgBad(bad);
  };

  const togglePush = async () => {
    if (!user || !notice) return;
    setBusy('push');
    setMsg('');
    try {
      if (pushState.subscribed) {
        const res = await disablePushNotices();
        showMsg(res.message, !res.ok);
      } else {
        const res = await enablePushNotices(notice.vapidPublicKey);
        showMsg(res.message, !res.ok);
      }
      await loadNotices();
    } catch (err) {
      showMsg(errorMessage(err), true);
    } finally {
      setBusy('');
    }
  };

  const toggleEmail = async () => {
    if (!user || !notice) return;
    setBusy('email');
    setMsg('');
    try {
      const res = await api<NoticeStatus & { message: string }>('/api/notices/prefs', { body: { email: !notice.email } });
      setNotice(res);
      showMsg(res.message || 'Notice settings saved.');
    } catch (err) {
      showMsg(errorMessage(err), true);
    } finally {
      setBusy('');
    }
  };

  const sendTest = async () => {
    setBusy('test');
    setMsg('');
    try {
      const res = await api<{ message: string }>('/api/notices/test', { body: {} });
      showMsg(res.message);
    } catch (err) {
      showMsg(errorMessage(err), true);
    } finally {
      setBusy('');
    }
  };

  const toggleAlert = async (key: 'creatorStarted' | 'creatorEnded' | 'followLive' | 'dailyLive') => {
    if (!user || !notice?.alerts) return;
    setBusy(`alert-${key}`);
    setMsg('');
    try {
      const res = await api<NoticeStatus & { message: string }>('/api/notices/alerts', {
        body: { [key]: !notice.alerts[key] },
      });
      setNotice(res);
      showMsg(res.message || 'Battle alert settings saved.');
    } catch (err) {
      showMsg(errorMessage(err), true);
    } finally {
      setBusy('');
    }
  };

  const doInstall = async () => {
    const outcome = await promptInstall();
    if (outcome === 'accepted') showMsg('App added to your home screen.');
    setInstallable(canInstall());
  };

  const nowMs = cal ? new Date(cal.now).getTime() + tick * 1000 : Date.now();
  const standalone = isStandalone();

  return (
    <div className="container section stage5-page s5-tonight">
      <div className="section-head">
        <div>
          <span className="section-kicker">
            <CalendarDays size={14} /> Tonight on stage · {todayLabel()}
          </span>
          <h1 className="display section-title">WHAT IS ON STAGE TONIGHT</h1>
        </div>
        <p className="section-sub">
          Live battles, room nights and what's coming up.
        </p>
        <PageArt name="tonight" />
      </div>

      <VoteRuleBox />

      {error && (
        <div className="notice notice-bad" role="alert">
          {error}
        </div>
      )}

      <div className="chip-row">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { loadCalendar(); loadNotices(); }}>
          <RefreshCw size={14} /> Refresh
        </button>
        <SiteShareButton className="btn btn-outline btn-sm" label="Share tonight" />
      </div>

      {cal?.theme && (
        <div className="card notice notice-gold" role="status">
          <Sparkles size={15} />
          <span>
            <strong>This week's theme: {cal.theme.title}.</strong> {cal.theme.description} Tag your song for this theme when you enter a battle.
          </span>
        </div>
      )}

      {loading && !cal ? (
        <p className="muted">Loading tonight's stage…</p>
      ) : cal ? (
        <>
          <section className="s5-section">
            <div className="s5-section-head">
              <h2 className="display s5-section-title">
                <span className="s5-live-dot" /> LIVE NOW
              </h2>
              <span className="s5-count">{cal.liveBattles.length} battle{cal.liveBattles.length === 1 ? '' : 's'} · {cal.liveNights.length} room night{cal.liveNights.length === 1 ? '' : 's'}</span>
            </div>
            {cal.liveBattles.length === 0 && cal.liveNights.length === 0 ? (
              <div className="card s5-empty">
                <p>Nothing is live this minute. Check "Coming up" below, or open the genres page to see the Daily Champion battles.</p>
                <Link to="/genres" className="btn btn-outline btn-sm">Browse genres <ArrowRight size={14} /></Link>
              </div>
            ) : (
              <div className="s5-live-grid">
                {cal.liveNights.map((n) => (
                  <Link key={`night-${n.id}`} to={n.href} className="card card-hover s5-live-card s5-night-card" style={{ borderTopColor: n.accentColor }}>
                    <div className="s5-card-tags">
                      <span className="status-pill open">ROOM NIGHT LIVE</span>
                      <span className="meta-chip"><Radio size={12} /> {n.entriesCount} {n.entriesCount === 1 ? 'entry' : 'entries'}</span>
                    </div>
                    <h3 className="display s5-live-title">{n.roomName}</h3>
                    <p className="s5-live-sub">Night #{n.number}{n.tagline ? ` · ${n.tagline}` : ''}</p>
                    <span className="s5-go">Open the room <ArrowRight size={15} /></span>
                  </Link>
                ))}
                {cal.liveBattles.filter((b) => !b.isRoom).map((b) => (
                  <Link key={`battle-${b.id}`} to={b.href} className="card card-hover s5-live-card">
                    <div className="s5-card-tags">
                      <span className="status-pill open">{b.isTournament ? 'TOURNAMENT LIVE' : 'LIVE'}</span>
                      <span className="meta-chip"><Volume2 size={12} /> {b.label}</span>
                      {b.genre && <span className="meta-chip gold-chip">{b.genre}</span>}
                    </div>
                    <h3 className="display s5-live-title">{b.title}</h3>
                    <p className="s5-live-sub">
                      <Clock size={13} /> Ends in {countdown(new Date(b.endsAt).getTime() - nowMs)} · Blind vote
                    </p>
                    <span className="s5-go">Listen and vote <ArrowRight size={15} /></span>
                  </Link>
                ))}
              </div>
            )}
            {cal.dailyNightsLive.length > 0 && (
              <div className="s5-daily-row">
                <span className="field-hint">Daily genre nights live now:</span>
                {cal.dailyNightsLive.map((d) => (
                  <Link key={d.battleId} to={d.href} className="s5-genre-chip">
                    <Sparkles size={13} /> {d.genre} <small>{countdown(new Date(d.endsAt).getTime() - nowMs)} left</small>
                  </Link>
                ))}
              </div>
            )}
          </section>

          {/* Install app + notices. They sit after live content so live comes first. */}
          <div className="s5-top-grid">
            <section className="card s5-card s5-install-card">
              <span className="section-kicker">
                <Smartphone size={14} /> Add to home screen
              </span>
              <h2 className="display s5-card-title">OPEN THE STAGE LIKE AN APP</h2>
              {standalone ? (
                <p className="s5-muted">
                  <Check size={15} /> You opened the installed app. It sits on your home screen and opens full screen.
                </p>
              ) : (
                <>
                  <p className="s5-muted">Add Song Face-Off to your phone. It opens full screen from your home screen.</p>
                  {installable ? (
                    <button type="button" className="btn btn-gold" onClick={doInstall}>
                      <Download size={16} /> Install app
                    </button>
                  ) : (
                    <details className="closed-details">
                      <summary>How to add it</summary>
                      <p className="field-hint">
                        On Android Chrome: open the menu (three dots) and tap <strong>Add to Home screen</strong>. On iPhone Safari: tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.
                      </p>
                    </details>
                  )}
                </>
              )}
            </section>

            <section className="card s5-card s5-notices-card" id="notices">
              <span className="section-kicker">
                <BellRing size={14} /> Notices
              </span>
              <h2 className="display s5-card-title">GET TOLD WHEN IT GOES LIVE</h2>
              {!user ? (
                <>
                  <p className="s5-muted">Log in to turn on phone notices and e-mail notices.</p>
                  <Link to="/login" className="btn btn-gold">
                    Log in <ArrowRight size={15} />
                  </Link>
                </>
              ) : (
                <>
                  <div className="s5-notice-row">
                    <div>
                      <strong>
                        <Bell size={15} /> Phone notices (this device)
                      </strong>
                      <p className="field-hint">
                        A phone notice when an artist you follow starts a battle, your genre night goes live, or a room night starts.
                      </p>
                    </div>
                    <button type="button" className={`btn btn-sm ${pushState.subscribed ? 'btn-ghost' : 'btn-gold'}`} onClick={togglePush} disabled={!!busy || !pushSupported()}>
                      {busy === 'push' ? 'Working…' : pushState.subscribed ? 'Turn off' : 'Turn on'}
                    </button>
                  </div>
                  {!pushSupported() && (
                    <p className="field-hint">This browser does not support phone notices. On iPhone, add the app to your home screen first.</p>
                  )}
                  {pushSupported() && pushState.permission === 'denied' && (
                    <p className="field-hint">Notices are blocked for this site. Allow notices in your browser settings, then try again.</p>
                  )}
                  <div className="s5-notice-row">
                    <div>
                      <strong>
                        <Mail size={15} /> E-mail notices
                      </strong>
                      <p className="field-hint">
                        Sent to {notice?.emailAddress || user.email}. We send live alerts and a short "Tonight on stage" list. {notice && !notice.emailConfigured ? 'The e-mail sender key is not set on the server yet, so mail waits in the queue.' : ''}
                      </p>
                    </div>
                    <button type="button" className={`btn btn-sm ${notice?.email ? 'btn-ghost' : 'btn-gold'}`} onClick={toggleEmail} disabled={!!busy}>
                      {busy === 'email' ? 'Saving…' : notice?.email ? 'Turn off' : 'Turn on'}
                    </button>
                  </div>
                  <div className="s5-alert-settings">
                    <strong>
                      <Bell size={15} /> Battle alerts
                    </strong>
                    <p className="field-hint">
                      Pick each alert you want. They use your phone and e-mail notices. At most one of each per battle. No alerts between 10 PM and 8 AM Central.
                    </p>
                    {([
                      ['creatorStarted', 'Your battle started', 'Creator alert'],
                      ['creatorEnded', 'Your battle ended, see the result.', 'Creator alert'],
                      ['followLive', 'A creator you follow is battling', 'Fan alert'],
                      ['dailyLive', 'The Daily Champion battle in your genre is live.', 'Fan alert'],
                    ] as const).map(([key, label, tag]) => {
                      const on = !!notice?.alerts?.[key];
                      return (
                        <div key={key} className="s5-notice-row">
                          <div>
                            <strong>{label}</strong>
                            <p className="field-hint">{tag}</p>
                          </div>
                          <button
                            type="button"
                            className={`btn btn-sm ${on ? 'btn-ghost' : 'btn-outline'}`}
                            onClick={() => toggleAlert(key)}
                            disabled={!!busy}
                            aria-pressed={on}
                          >
                            {busy === `alert-${key}` ? 'Saving…' : on ? 'On · Turn off' : 'Off · Turn on'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  <div className="s5-notice-foot">
                    <button type="button" className="btn btn-outline btn-sm" onClick={sendTest} disabled={!!busy || !pushState.subscribed}>
                      <BellRing size={14} /> {busy === 'test' ? 'Sending…' : 'Send a test notice'}
                    </button>
                    <span className="field-hint">Notices never buy votes or wins. You choose what you get.</span>
                  </div>
                </>
              )}
              {msg && (
                <div className={`notice ${msgBad ? 'notice-bad' : 'notice-good'}`} role="status">
                  {msg}
                </div>
              )}
            </section>
          </div>

          <section className="s5-section">
            <div className="s5-section-head">
              <h2 className="display s5-section-title">COMING UP</h2>
              <span className="s5-count">{cal.upcoming.length} event{cal.upcoming.length === 1 ? '' : 's'}</span>
            </div>
            {cal.upcoming.length === 0 ? (
              <div className="card s5-empty">
                <p>No tournaments on the calendar yet. Daily genre nights start by themselves when two songs are free.</p>
                <Link to="/tournaments" className="btn btn-outline btn-sm">See tournaments <ArrowRight size={14} /></Link>
              </div>
            ) : (
              <div className="s5-upcoming-list">
                {cal.upcoming.map((u) => (
                  <Link key={`t-${u.id}`} to={u.href} className="card card-hover s5-upcoming-row">
                    <div className="s5-upcoming-main">
                      <span className="section-kicker"><Trophy size={13} /> {u.status === 'live' ? 'Bracket live' : 'Tournament'}</span>
                      <strong>{u.name}</strong>
                      <span className="field-hint">{u.genre ? `${u.genre} only` : 'Open Genre weekend · by choice'} · {u.entriesCount}/{u.maxEntries} songs</span>
                    </div>
                    <div className="s5-upcoming-meta">
                      <span><Clock size={14} /> {u.status === 'live' ? 'Live now' : localTime(u.startsAt)}</span>
                      <span>Entry and prizes on the tournament page</span>
                    </div>
                    <span className="card-go"><ArrowRight size={16} /></span>
                  </Link>
                ))}
              </div>
            )}
          </section>

          {cal.recentWinners.length > 0 && (
            <section className="s5-section">
              <div className="s5-section-head">
                <h2 className="display s5-section-title">WINNERS IN THE LAST 24 HOURS</h2>
              </div>
              <div className="s5-winners-grid">
                {cal.recentWinners.map((w) => (
                  <Link key={w.id} to={w.href} className="card card-hover s5-winner-card">
                    <span className="section-kicker"><Trophy size={13} /> {w.battleTitle}</span>
                    <strong className="display s5-winner-title">{w.winnerTitle || 'Battle finished'}</strong>
                    <span className="s5-live-sub">{w.winnerArtist ? `by ${w.winnerArtist}` : ''}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </>
      ) : null}

      <div className="notice notice-info s5-rule-note">
        <Sparkles size={15} />
        <span>Turn on notices so you never miss a battle.</span>
      </div>
    </div>
  );
}
