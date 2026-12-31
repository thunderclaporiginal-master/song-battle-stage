import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BellRing, Crown, Flame, Globe2, Headphones, Megaphone, Radio, Smartphone, Sparkles, Ticket, Trophy, Upload, Vote } from '../components/icons';
import { api, countdown, errorMessage } from '../api';
import { useAuth } from '../auth';
import { socket } from '../socket';
import SongCover from '../components/SongCover';
import IntroOverlay from '../components/IntroOverlay';
import SponsorSlot from '../components/SponsorSlot';
import SiteShareButton from '../components/SiteShareButton';
import PageArt from '../components/PageArt';
import ArtGallery from '../components/ArtGallery';
import type { Battle, Champion, GenreOverview, LeaderRow, Song } from '../types';
import { CATEGORY_META } from '../types';
import { PLACEMENT_RULE } from '../ruleCopy';

function genreIsActive(g: GenreOverview): boolean {
  return (g.stats?.creators || 0) + (g.stats?.songs || 0) + (g.stats?.liveBattles || 0) > 0;
}

function sortActiveGenres(list: GenreOverview[]): GenreOverview[] {
  return [...list].sort(
    (a, b) =>
      b.stats.liveBattles - a.stats.liveBattles ||
      b.stats.songs - a.stats.songs ||
      b.stats.creators - a.stats.creators,
  );
}

function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

function LiveCard({ battle, now }: { battle: Battle; now: number }) {
  const left = new Date(battle.endsAt).getTime() - now;
  return (
    <Link to={`/battle/${battle.id}`} className="battle-card card card-hover">
      <div className="battle-card-covers">
        <SongCover coverUrl={battle.songA.coverUrl} title={battle.songA.title} genre={battle.songA.genre} size="sm" />
        <div className="cover-vs">VS</div>
        <SongCover coverUrl={battle.songB.coverUrl} title={battle.songB.title} genre={battle.songB.genre} size="sm" />
        <div className="battle-card-top">
          <span className="live-pill">
            <span className="live-dot" /> LIVE
          </span>
          {battle.isFeatured && (
            <span className="feature-pill">
              <Sparkles size={12} /> Paid spotlight
            </span>
          )}
        </div>
      </div>
      <div className="battle-card-body">
        <span className="battle-mode">{battle.modeLabel}</span>
        <h3>
          {battle.songA.title} <em>vs</em> {battle.songB.title}
        </h3>
        <div className="battle-card-meta">
          <span className="meta-chip">
            <Vote size={14} /> {battle.totalVotes} vote{battle.totalVotes === 1 ? '' : 's'}
          </span>
          <span className="meta-chip blind-chip">Labels hidden</span>
        </div>
        <div className="battle-card-foot">
          <span className="timer-text">
            <Radio size={14} /> {left > 0 ? `Ends in ${countdown(left)}` : 'Finalizing…'}
          </span>
          <span className="card-go">
            Enter <ArrowRight size={16} />
          </span>
        </div>
      </div>
    </Link>
  );
}

function FinishedCard({ battle }: { battle: Battle }) {
  const winner = battle.winnerSongId === battle.songA.id ? battle.songA : battle.songB;
  const meta = winner.category ? CATEGORY_META[winner.category] : null;
  return (
    <Link to={`/battle/${battle.id}`} className="result-card card card-hover">
      <div className="result-covers">
        <SongCover coverUrl={battle.songA.coverUrl} title={battle.songA.title} genre={battle.songA.genre} size="xs" />
        <SongCover coverUrl={battle.songB.coverUrl} title={battle.songB.title} genre={battle.songB.genre} size="xs" />
      </div>
      <div className="result-body">
        <span className="battle-mode">{battle.modeLabel}</span>
        <h3>
          <Trophy size={15} /> {winner.title}
        </h3>
        <p className="result-creator">
          {winner.creator?.name || 'Creator'} · {winner.genre}
          {winner.category && meta && (
            <span className="category-pill tiny" style={{ ['--cat' as any]: meta.color }}>
              {winner.category}
            </span>
          )}
        </p>
        <p className="result-score">
          {battle.score?.a ?? 0} – {battle.score?.b ?? 0} vote{battle.totalVotes === 1 ? '' : 's'} · {battle.totalVotes} total
        </p>
      </div>
      <ArrowRight size={18} className="result-arrow" />
    </Link>
  );
}

export default function Home() {
  const { user, refresh: refreshUser } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  const [saveError, setSaveError] = useState('');
  const [live, setLive] = useState<Battle[]>([]);
  const [liveCount, setLiveCount] = useState(0);
  const [finished, setFinished] = useState<Battle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [genres, setGenres] = useState<GenreOverview[]>([]);
  const [topCreators, setTopCreators] = useState<LeaderRow[]>([]);
  const [promotedSongs, setPromotedSongs] = useState<Song[]>([]);
  const [theme, setTheme] = useState<{ key: string; title: string; description: string } | null>(null);
  const now = useNow();

  useEffect(() => {
    let active = true;
    api<{ theme: { key: string; title: string; description: string } | null }>('/api/themes/current')
      .then((res) => {
        if (active) setTheme(res.theme || null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([api<{ genres: GenreOverview[] }>('/api/genres'), api<{ genreLeaders: LeaderRow[] }>('/api/leaderboards?limit=5')])
      .then(([g, l]) => {
        if (!active) return;
        setGenres(g.genres || []);
        setTopCreators(l.genreLeaders || []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      // Home and Tonight both use the Tonight calendar for the live count and the live battle list,
      // so the two pages can never disagree about what is live.
      const [liveRes, finRes, promoRes, calRes] = await Promise.all([
        api<{ battles: Battle[] }>('/api/battles?status=live&limit=60'),
        api<{ battles: Battle[] }>('/api/battles?status=finished&limit=6'),
        api<{ songs: Song[] }>('/api/promotions/featured'),
        api<{ counts: { liveBattles: number }; liveBattles: Array<{ id: number }> }>('/api/calendar/tonight'),
      ]);
      const tonightIds = new Set((calRes.liveBattles || []).map((b) => b.id));
      const liveList = (liveRes.battles || []).filter((b) => tonightIds.has(b.id));
      setLive(liveList);
      setLiveCount(calRes.counts?.liveBattles ?? liveList.length);
      setFinished(finRes.battles);
      setPromotedSongs(promoRes.songs || []);
      setError('');
    } catch (err) {
      if (!quiet) setError(errorMessage(err));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    let timer: number | undefined;
    const onLobby = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => load(true), 400);
    };
    socket.on('lobby:update', onLobby);
    return () => {
      window.clearTimeout(timer);
      socket.off('lobby:update', onLobby);
    };
  }, [load]);

  const saveStreak = async () => {
    setSaveBusy(true);
    setSaveNotice('');
    setSaveError('');
    try {
      const res = await api<{ message: string }>('/api/me/streak/save', { body: {} });
      setSaveNotice(res.message || 'Streak saved.');
      await refreshUser();
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSaveBusy(false);
    }
  };

  const featured = live.find((b) => b.isFeatured) || live[0] || null;
  const others = live.filter((b) => b.id !== featured?.id);
  const activeGenres = genres.filter(genreIsActive);
  const hasActiveGenres = activeGenres.length > 0;
  const mainGenres = hasActiveGenres ? sortActiveGenres(activeGenres) : genres;
  const emptyGenres = hasActiveGenres ? genres.filter((g) => !genreIsActive(g)) : [];

  return (
    <div className="home-page">
      <IntroOverlay />
      <section className="hero">
        <div className="hero-beam beam-a" aria-hidden="true" />
        <div className="hero-beam beam-b" aria-hidden="true" />
        <div className="hero-dots" aria-hidden="true" />
        <div className="container hero-grid">
          <div className="hero-copy">
            <span className="eyebrow">
              <span className="live-dot" /> The blind song face-off
            </span>
            <h1 className="display hero-title">
              HEAR ARTIST A.
              <br />
              HEAR ARTIST B.
              <br />
              <span className="text-gold">VOTE.</span>
            </h1>
            <p className="hero-lede">No names. No labels. Just two songs and your ears.</p>
            <div className="hero-cta">
              {featured ? (
                <Link to={`/battle/${featured.id}`} className="btn btn-gold btn-lg">
                  <Headphones size={19} /> Enter the Battle Room
                </Link>
              ) : (
                <a href="#live-battles" className="btn btn-gold btn-lg">
                  <Radio size={19} /> See what’s live
                </a>
              )}
            </div>
            <p className="hero-free-hook">
              <Ticket size={16} />
              <span>Fans join, chat, and vote free. Money never buys votes or wins.</span>
            </p>
            <div className="hero-proof">
              <span>
                <Vote size={15} /> One vote per account
              </span>
              <span>
                <Sparkles size={15} /> Labels reveal after you vote
              </span>
            </div>
            <div className="hero-share-row">
              <SiteShareButton className="hero-share-link" />
            </div>
          </div>

          <div className="hero-stage">
            {featured ? (
              <div className="spotlight card">
                <div className="spotlight-head">
                  <span className="live-pill">
                    <span className="live-dot" /> LIVE NOW
                  </span>
                  {featured.primeTime && (
                    <span className="feature-pill prime">
                      <Sparkles size={12} /> PRIME TIME
                    </span>
                  )}
                  <span className="spotlight-mode">{featured.modeLabel}</span>
                </div>
                <div className="spotlight-cover-stage">
                  <div className="spotlight-glow" aria-hidden="true" />
                  <div className="spotlight-cover left">
                    <SongCover coverUrl={featured.songA.coverUrl} title={featured.songA.title} genre={featured.songA.genre} size="lg" />
                    <span className="spotlight-tag">Artist A</span>
                  </div>
                  <div className="spotlight-vs">VS</div>
                  <div className="spotlight-cover right">
                    <SongCover coverUrl={featured.songB.coverUrl} title={featured.songB.title} genre={featured.songB.genre} size="lg" />
                    <span className="spotlight-tag">Artist B</span>
                  </div>
                </div>
                <h2 className="spotlight-title">
                  {featured.songA.title} <em>vs</em> {featured.songB.title}
                </h2>
                <div className="spotlight-meta">
                  <span>{featured.title}</span>
                  <span className="dot-sep">•</span>
                  <span>{featured.totalVotes} vote{featured.totalVotes === 1 ? '' : 's'} cast</span>
                  <span className="dot-sep">•</span>
                  <span>{featured.endsAt > new Date(now).toISOString() ? countdown(new Date(featured.endsAt).getTime() - now) + ' left' : 'Finalizing…'}</span>
                </div>
                <Link to={`/battle/${featured.id}`} className="btn btn-gold btn-block btn-lg spotlight-btn">
                  <Headphones size={19} /> Listen &amp; Vote <ArrowRight size={18} />
                </Link>
                <p className="spotlight-note">Artist names and category labels stay hidden until you vote.</p>
              </div>
            ) : loading ? (
              <div className="spotlight card skeleton-card" aria-label="Loading live battles">
                <div className="skeleton skeleton-line wide" />
                <div className="skeleton skeleton-cover" />
                <div className="skeleton skeleton-line" />
              </div>
            ) : (
              <div className="spotlight empty-spotlight card">
                <PageArt name="home-stage" className="empty-art" />
                <h3>The stage is warming up</h3>
                <p>
                  {isAdmin
                    ? 'No battle is live right now. Admin accounts only run the site.'
                    : 'No battle is live right now. Upload a song to start the next one.'}
                </p>
                {!isAdmin && (
                  <Link to="/upload" className="btn btn-gold">
                    Upload a song
                  </Link>
                )}
              </div>
            )}
            <SponsorSlot placement="home" limit={2} />
          </div>
        </div>
      </section>

      {theme && (
        <div className="container">
          <div className="card notice notice-gold" role="status">
            <Sparkles size={15} />
            <span>
              <strong>This week's theme: {theme.title}.</strong> {theme.description} Creators can tag a song for the theme when entering a battle.
            </span>
          </div>
        </div>
      )}

      {user && ((user.voteStreak && user.voteStreak > 0) || user.canSaveStreak) && (
        <div className="container">
          <div className="card streak-prompt" role="status">
            <Flame size={18} />
            {user.canSaveStreak ? (
              <>
                <span>
                  <strong>Your {user.savableStreak || 0}-day streak is at risk.</strong> You missed a day. Save it free once a week.
                </span>
                <button type="button" className="btn btn-gold btn-sm" onClick={saveStreak} disabled={saveBusy}>
                  {saveBusy ? 'Saving…' : 'Save my streak'}
                </button>
              </>
            ) : user.votedToday ? (
              <span>
                <strong>{user.voteStreak}-day streak.</strong> You voted today. Come back tomorrow to keep it.
              </span>
            ) : (
              <span>
                <strong>{user.voteStreak}-day streak.</strong> Vote today to keep your streak.
              </span>
            )}
          </div>
          {saveNotice && <div className="notice notice-good">{saveNotice}</div>}
          {saveError && <div className="form-error" role="alert">{saveError}</div>}
        </div>
      )}

      <section id="live-battles" className="section container">
        <div className="section-head">
          <div>
            <span className="section-kicker">
              <Radio size={14} /> Live battles · {liveCount} live battle{liveCount === 1 ? '' : 's'}
            </span>
            <h2 className="display section-title">ON STAGE RIGHT NOW</h2>
          </div>
          <p className="section-sub">Listen to both songs, then vote.</p>
        </div>

        {error && (
          <div className="form-error">
            {error}{' '}
            <button type="button" className="text-link as-link" onClick={() => load()}>
              Try again
            </button>
          </div>
        )}

        {loading ? (
          <div className="battle-grid">
            {[0, 1, 2].map((i) => (
              <div className="battle-card card skeleton-card" key={i}>
                <div className="skeleton skeleton-cover" />
                <div className="skeleton skeleton-line wide" />
                <div className="skeleton skeleton-line" />
              </div>
            ))}
          </div>
        ) : others.length ? (
          <div className="battle-grid">
            {others.map((b) => (
              <LiveCard key={b.id} battle={b} now={now} />
            ))}
          </div>
        ) : (
          <div className="empty-state card">
            <PageArt name="live-battles" className="empty-art" />
            <h3>{featured ? 'No other battles live yet' : 'No battles live right now'}</h3>
            <p>
              {isAdmin
                ? 'Admin accounts only run the site. Use a creator account to upload or enter battles.'
                : 'Upload a song and start the next battle.'}
            </p>
            {!isAdmin && (
              <Link to="/upload" className="btn btn-gold">
                <Upload size={17} /> Upload a song
              </Link>
            )}
          </div>
        )}
      </section>

      <section className="how-section">
        <div className="container">
          <div className="section-head center">
            <div>
              <span className="section-kicker">
                <Sparkles size={14} /> How it works
              </span>
              <h2 className="display section-title">HOW IT WORKS</h2>
            </div>
          </div>
          <div className="how-grid">
            <div className="how-card">
              <span className="how-num">01</span>
              <div className="how-icon how-icon-headphones">
                <Headphones size={24} />
              </div>
              <h3>Hear both songs, then vote.</h3>
              <p>Both songs play in full. Names and labels stay hidden until you vote.</p>
            </div>
            <div className="how-card">
              <span className="how-num">02</span>
              <div className="how-icon">
                <Sparkles size={24} />
              </div>
              <h3>The labels drop</h3>
              <p>After you vote, see who made each song and how.</p>
            </div>
            <div className="how-card">
              <span className="how-num">03</span>
              <div className="how-icon">
                <Upload size={24} />
              </div>
              <h3>Upload your song</h3>
              <p>Create a free account, upload an MP3, WAV, or M4A, and pick your genre.</p>
              {!isAdmin && (
                <Link to="/upload" className="text-link how-card-link">
                  Upload a song <ArrowRight size={14} />
                </Link>
              )}
              <Link to="/pricing" className="text-link how-card-link">
                See all pricing <ArrowRight size={14} />
              </Link>
            </div>
          </div>
          <details className="card closed-details">
            <summary>
              <Smartphone size={16} /> Install the app and get alerts
            </summary>
            <p>Add Song Face-Off to your home screen. Turn on phone or e-mail notices on Tonight. We tell you when a battle or a room night goes live.</p>
            <Link to="/tonight#notices" className="text-link how-card-link">
              <BellRing size={14} /> Install and alert steps
            </Link>
          </details>
          <div className="how-actions">
            <Link to="/how-it-works" className="btn btn-outline">
              How it works
            </Link>
            <Link to="/tonight#notices" className="btn btn-gold">
              <Smartphone size={16} /> Install app and turn on alerts
            </Link>
          </div>
        </div>
      </section>

      <section className="section container stage2-home-section">
        <div className="section-head compact">
          <div>
            <span className="section-kicker">
              <Globe2 size={14} /> Same-genre match
            </span>
            <h2 className="display section-title">PICK YOUR LANE</h2>
          </div>
          <Link to="/genres" className="btn btn-outline btn-sm">
            All genre pages <ArrowRight size={15} />
          </Link>
        </div>
        <p className="section-sub home-rule-line">Songs battle their own genre. Open Genre is always a choice.</p>
        <div className="genre-rail">
          {mainGenres.map((g) => (
            <Link key={g.genre} to={`/genres/${g.slug}`} className="genre-rail-card card card-hover">
              <div className="genre-rail-top">
                <strong>{g.genre}</strong>
                {g.dailyBattleId && <span className="live-dot" />}
              </div>
              <small>{g.blurb}</small>
              <div className="genre-rail-foot">
                {g.stats.liveBattles > 0 && (
                  <span>
                    {g.stats.liveBattles} live battle{g.stats.liveBattles === 1 ? '' : 's'}
                  </span>
                )}
                <span>{g.champion ? `Champion: ${g.champion.userName}` : 'No champion yet'}</span>
              </div>
            </Link>
          ))}
        </div>
        {emptyGenres.length > 0 && (
          <details className="more-genres" style={{ marginTop: 12 }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>More genres</summary>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 14px', marginTop: 10 }}>
              {emptyGenres.map((g) => (
                <Link key={g.genre} to={`/genres/${g.slug}`} className="text-link">
                  {g.genre} <ArrowRight size={13} />
                </Link>
              ))}
            </div>
          </details>
        )}
      </section>

      <section className="section container">
        <div className="home-stage2-grid">
          <div className="card daily-strip-card">
            <span className="section-kicker">
              <Crown size={14} /> Daily Champions
            </span>
            <h3 className="display">ONE BELT PER GENRE</h3>
            {genres.some((g) => g.champion) ? (
              <ul className="daily-champ-list">
                {genres
                  .filter((g) => g.champion)
                  .slice(0, 5)
                  .map((g) => {
                    const c = g.champion as Champion;
                    return (
                      <li key={g.genre}>
                        <Crown size={15} />
                        <span>
                          <strong>{g.genre}:</strong> {c.userName} · “{c.songTitle}”
                          <small>{c.isCurrent ? 'Current champion' : 'Most recent champion'}</small>
                        </span>
                      </li>
                    );
                  })}
              </ul>
            ) : (
              <p className="muted small">
                {genres.some((g) => g.dailyBattleId)
                  ? 'Daily Champion battles are live now. Each genre crowns its winner when its 24-hour battle ends.'
                  : 'No Daily Champion battle is live right now. The stage is opening soon: upload a song to start a battle. Each genre crowns its winner when its 24-hour battle ends.'}
              </p>
            )}
            <Link to="/genres" className="text-link">
              See all 13 genre pages <ArrowRight size={14} />
            </Link>
          </div>
          <div className="card daily-strip-card">
            <span className="section-kicker">
              <Trophy size={14} /> Leaderboards
            </span>
            <h3 className="display">TOP CREATORS</h3>
            {topCreators.length ? (
              <ol className="leader-list">
                {topCreators.map((c) => (
                  <li key={c.userId}>
                    <span className="leader-rank">{c.rank}</span>
                    <Link to={`/u/${c.userId}`} className="leader-name">
                      {c.name}
                    </Link>
                    <span className="leader-score">{c.score} pts</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="muted small">Finish a battle to put a creator on the board.</p>
            )}
          </div>
        </div>
      </section>

      {promotedSongs.length > 0 && (
        <section className="section container home-promoted" aria-label="Paid spotlight songs">
          <div className="section-head">
            <div>
              <span className="section-kicker">
                <Sparkles size={14} /> Paid spotlight
              </span>
              <h2 className="display section-title">SPOTLIGHT</h2>
            </div>
          </div>
          <p className="section-sub home-rule-line">{PLACEMENT_RULE}</p>
          <div className="m3-promoted-rail">
            {promotedSongs.map((s) => (
              <Link key={s.id} to={`/song/${s.id}`} className="m3-promoted-card card card-hover">
                <SongCover coverUrl={s.coverUrl} title={s.title} genre={s.genre} size="md" />
                <div className="m3-promoted-info">
                  <span className="feature-pill"><Sparkles size={11} /> {s.primeTime ? 'Paid spotlight · Prime Time' : 'Paid spotlight'}</span>
                  <strong>{s.title}</strong>
                  <small>{s.creator?.name ? `by ${s.creator.name} · ` : ''}{s.genre}</small>
                </div>
                <ArrowRight size={16} />
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="section container">
        <div className="section-head">
          <div>
            <span className="section-kicker">
              <Trophy size={14} /> Recent results
            </span>
            <h2 className="display section-title">THE CROWD HAS SPOKEN</h2>
          </div>
          <p className="section-sub">Every finished battle is revealed for everyone: labels, creators, score.</p>
        </div>
        {finished.length ? (
          <div className="results-grid">
            {finished.map((b) => (
              <FinishedCard key={b.id} battle={b} />
            ))}
          </div>
        ) : (
          <div className="empty-state card">
            <Trophy size={28} />
            <h3>No finished battles yet</h3>
            <p>Be in the first room when the timer hits zero.</p>
            <div className="empty-actions">
              <Link to="/tonight" className="btn btn-outline">
                <Radio size={16} /> See what's on tonight
              </Link>
            </div>
          </div>
        )}
      </section>

      <section className="section container m3-home-section">
        <div className="section-head compact">
          <div>
            <span className="section-kicker">
              <Sparkles size={14} /> More ways on stage
            </span>
            <h2 className="display section-title">MORE WAYS TO PLAY</h2>
          </div>
        </div>
        <div className="m3-home-grid">
          <Link to="/tournaments" className="card card-hover m3-home-card">
            <Trophy size={22} />
            <strong>Weekend tournament</strong>
            <small>8 songs. One bracket. Free entry. Fans vote the winner.</small>
            <span className="card-go">See tournaments <ArrowRight size={15} /></span>
          </Link>
          <Link to="/pro" className="card card-hover m3-home-card">
            <Crown size={22} />
            <strong>Creator Pro</strong>
            <small>More songs, analytics, a custom profile and a verified badge.</small>
            <span className="card-go">See Creator Pro <ArrowRight size={15} /></span>
          </Link>
          <div className="card card-hover m3-home-card">
            <Sparkles size={22} />
            <Link to="/wallet">
              <strong>Tips, paid spotlight, wallet</strong>
            </Link>
            <small>Tip an artist you like. Tips never count as votes.</small>
            <span className="card-go home-card-links">
              <Link to="/wallet">Open wallet <ArrowRight size={15} /></Link>
              <Link to="/pricing">See all pricing <ArrowRight size={15} /></Link>
            </span>
          </div>
          <Link to="/sponsors" className="card card-hover m3-home-card">
            <Megaphone size={22} />
            <strong>Sponsor slots</strong>
            <small>Put your brand on the stage. Sponsors never pick winners.</small>
            <span className="card-go">Book a sponsor slot <ArrowRight size={15} /></span>
          </Link>
          <Link to="/fan-pass" className="card card-hover m3-home-card">
            <Sparkles size={22} />
            <strong>Fan Pass</strong>
            <small>A PASS badge, the Fan Lounge and Finals Night predictions.</small>
            <span className="card-go">See Fan Pass <ArrowRight size={15} /></span>
          </Link>
          <Link to="/rooms" className="card card-hover m3-home-card">
            <Radio size={22} />
            <strong>Battle rooms</strong>
            <small>Run a battle night with your own name and logo.</small>
            <span className="card-go">Open battle rooms <ArrowRight size={15} /></span>
          </Link>
        </div>
      </section>

      <ArtGallery />
    </div>
  );
}
