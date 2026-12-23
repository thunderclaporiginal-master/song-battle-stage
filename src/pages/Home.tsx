import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BellRing, Crown, Globe2, Headphones, Megaphone, Radio, ReceiptText, Smartphone, Sparkles, Ticket, Trophy, Upload, Vote, Zap } from 'lucide-react';
import { api, countdown, errorMessage } from '../api';
import { socket } from '../socket';
import SongCover from '../components/SongCover';
import IntroOverlay from '../components/IntroOverlay';
import SponsorSlot from '../components/SponsorSlot';
import SiteShareButton from '../components/SiteShareButton';
import type { Battle, Champion, GenreOverview, LeaderRow, Song } from '../types';
import { CATEGORY_META } from '../types';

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
              <Sparkles size={12} /> Featured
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
          {battle.score?.a ?? 0} – {battle.score?.b ?? 0} votes · {battle.totalVotes} total
        </p>
      </div>
      <ArrowRight size={18} className="result-arrow" />
    </Link>
  );
}

export default function Home() {
  const [live, setLive] = useState<Battle[]>([]);
  const [liveCount, setLiveCount] = useState(0);
  const [finished, setFinished] = useState<Battle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [genres, setGenres] = useState<GenreOverview[]>([]);
  const [topCreators, setTopCreators] = useState<LeaderRow[]>([]);
  const [promotedSongs, setPromotedSongs] = useState<Song[]>([]);
  const now = useNow();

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

  const featured = live.find((b) => b.isFeatured) || live[0] || null;
  const others = live.filter((b) => b.id !== featured?.id);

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
            <p className="hero-lede">
              No names. No category labels. Just two songs and your ears. Listen 20 seconds to each song, lock your vote, then watch the labels drop.
            </p>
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
              <Link to="/upload" className="btn btn-outline btn-lg">
                <Upload size={18} /> Upload your song
              </Link>
            </div>
            <p className="hero-free-hook">
              <Ticket size={16} />
              <span>
                <strong>Creators:</strong> Your first battle is free. Then $5 per battle. <strong>Fans:</strong> Join free to listen, chat, and
                vote.
              </span>
            </p>
            <div className="hero-proof">
              <span>
                <Zap size={15} /> 20 seconds on each song to unlock your vote
              </span>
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
                  <span>{featured.totalVotes} votes cast</span>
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
                <Crown size={40} />
                <h3>The stage is warming up</h3>
                <p>No battle is live right now. Upload a song to start the next one.</p>
                <Link to="/upload" className="btn btn-gold">
                  Upload a song
                </Link>
              </div>
            )}
            <SponsorSlot placement="home" limit={2} />
          </div>
        </div>
      </section>

      <section id="live-battles" className="section container">
        <div className="section-head">
          <div>
            <span className="section-kicker">
              <Radio size={14} /> Live battles · {liveCount} live
            </span>
            <h2 className="display section-title">ON STAGE RIGHT NOW</h2>
          </div>
          <p className="section-sub">Jump in, listen to both sides, and vote. The score appears after your vote.</p>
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
            <Radio size={30} />
            <h3>{featured ? 'No other battles live yet' : 'No battles live right now'}</h3>
            <p>
              {featured
                ? 'The featured battle is the place to be. Or upload a song and start your own.'
                : 'The stage is open and quiet. Upload a song and be first in the next battle.'}
            </p>
            <Link to="/upload" className="btn btn-gold">
              <Upload size={17} /> Upload a song
            </Link>
          </div>
        )}
      </section>

      <section className="trust-strip">
        <div className="container trust-inner">
          <span className="trust-label">THE STAGE RULE</span>
          <p>
            Money buys stage, status, and access. <strong>Money never buys votes or wins.</strong>
          </p>
          <span className="trust-tags">No pay-to-win · One account, one vote · Honest categories</span>
        </div>
      </section>

      <section className="section container m3-home-section">
        <div className="section-head compact">
          <div>
            <span className="section-kicker">
              <Sparkles size={14} /> Tournaments · Creator Pro · Wallet
            </span>
            <h2 className="display section-title">MORE STAGE. SAME FAIR VOTES.</h2>
          </div>
          <p className="section-sub">Money buys stage, status, and access. It never buys votes or wins.</p>
        </div>
        <div className="m3-home-grid">
          <Link to="/tournaments" className="card card-hover m3-home-card">
            <Trophy size={22} />
            <strong>Weekend tournament</strong>
            <small>8 songs, automatic bracket, entry fee, prize payout records. Bracket battles advance by themselves.</small>
            <span className="card-go">See tournaments <ArrowRight size={15} /></span>
          </Link>
          <Link to="/pro" className="card card-hover m3-home-card">
            <Crown size={22} />
            <strong>Creator Pro</strong>
            <small>50 active songs, analytics, custom profile color and tagline, verified badge, early tournament access.</small>
            <span className="card-go">See Creator Pro <ArrowRight size={15} /></span>
          </Link>
          <Link to="/wallet" className="card card-hover m3-home-card">
            <Sparkles size={22} />
            <strong>Tips, featured slots, wallet</strong>
            <small>Send an optional tip to an artist during a live battle. A tip never counts as a vote. Book a Featured slot ($4.99 / 24 hours, $9.99 / 72 hours) or Prime Time ($14.99 / 72 hours). Wallet balance, payouts, and receipts.</small>
            <span className="card-go">Open wallet <ArrowRight size={15} /></span>
          </Link>
        </div>
      </section>

      <section className="section container m3-home-section stage4-home-section">
        <div className="section-head compact">
          <div>
            <span className="section-kicker">
              <Sparkles size={14} /> Sponsors · Fan Pass · Battle rooms
            </span>
            <h2 className="display section-title">YOUR NIGHT. YOUR ROOM. YOUR FANS.</h2>
          </div>
          <p className="section-sub">Money buys stage, status, and access. It never buys votes or wins. Fan Pass never buys votes or wins.</p>
        </div>
        <div className="m3-home-grid stage4-home-grid">
          <Link to="/sponsors" className="card card-hover m3-home-card">
            <Megaphone size={22} />
            <strong>Sponsor slots</strong>
            <small>Sponsor a genre night, a live battle, or the homepage spotlight. Sponsor name and logo show clean in page flow, never covering a battle. Every sponsor is checked before it goes live.</small>
            <span className="card-go">Book a sponsor slot <ArrowRight size={15} /></span>
          </Link>
          <Link to="/fan-pass" className="card card-hover m3-home-card">
            <Sparkles size={22} />
            <strong>Fan Pass · $4.99/month</strong>
            <small>PASS badge, private Fan Lounge chat, Finals Night access, and the prediction game. Fan Pass never buys votes or wins.</small>
            <span className="card-go">See Fan Pass <ArrowRight size={15} /></span>
          </Link>
          <Link to="/rooms" className="card card-hover m3-home-card">
            <Radio size={22} />
            <strong>White-label battle rooms</strong>
            <small>Bars, schools, churches, radio, and creators rent a room with their name, logo, genre rules, and entry price. You run the night. The system automates battles, voting, reveal, chat, and payout records.</small>
            <span className="card-go">Open battle rooms <ArrowRight size={15} /></span>
          </Link>
          <Link to="/wallet" className="card card-hover m3-home-card">
            <ReceiptText size={22} />
            <strong>Analytics & receipts</strong>
            <small>Sponsor and room analytics: views, votes, shares, clicks, entries, revenue. All payments show receipts in your wallet.</small>
            <span className="card-go">Open wallet <ArrowRight size={15} /></span>
          </Link>
        </div>
      </section>

      <section className="section container stage2-home-section">
        <div className="section-head compact">
          <div>
            <span className="section-kicker">
              <Globe2 size={14} /> Locked genres
            </span>
            <h2 className="display section-title">PICK YOUR LANE</h2>
          </div>
          <Link to="/genres" className="btn btn-outline btn-sm">
            All genre pages <ArrowRight size={15} />
          </Link>
        </div>
        <p className="section-sub home-rule-line">
          Every song battles its own genre by default. Open Genre is a choice, never a force. What-cha-Wanna-call-it battles What-cha-Wanna-call-it by default.
        </p>
        <div className="genre-rail">
          {genres.map((g) => (
            <Link key={g.genre} to={`/genres/${g.slug}`} className="genre-rail-card card card-hover">
              <div className="genre-rail-top">
                <strong>{g.genre}</strong>
                {g.dailyBattleId && <span className="live-dot" />}
              </div>
              <small>{g.blurb}</small>
              <div className="genre-rail-foot">
                <span>{g.stats.liveBattles} live</span>
                <span>{g.champion ? `Champion: ${g.champion.userName}` : 'No champion yet'}</span>
              </div>
            </Link>
          ))}
        </div>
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
            <Link to="/leaderboards" className="text-link">
              Genre, category, top voter, Best Ear <ArrowRight size={14} />
            </Link>
          </div>
        </div>
      </section>

      {promotedSongs.length > 0 && (
        <section className="section container home-promoted" aria-label="Featured songs">
          <div className="section-head">
            <div>
              <span className="section-kicker">
                <Sparkles size={14} /> Featured songs
              </span>
              <h2 className="display section-title">SPOTLIGHT</h2>
            </div>
          </div>
          <p className="section-sub home-rule-line">Artists paid for featured placement. Promotion buys stage and reach, never votes or wins.</p>
          <div className="m3-promoted-rail">
            {promotedSongs.map((s) => (
              <Link key={s.id} to={`/song/${s.id}`} className="m3-promoted-card card card-hover">
                <SongCover coverUrl={s.coverUrl} title={s.title} genre={s.genre} size="md" />
                <div className="m3-promoted-info">
                  <span className="feature-pill"><Sparkles size={11} /> {s.primeTime ? 'Prime Time' : 'Featured'}</span>
                  <strong>{s.title}</strong>
                  <small>{s.creator?.name ? `by ${s.creator.name} · ` : ''}{s.genre}</small>
                </div>
                <ArrowRight size={16} />
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="how-section">
        <div className="container">
          <div className="section-head center">
            <div>
              <span className="section-kicker">
                <Sparkles size={14} /> How it works
              </span>
              <h2 className="display section-title">FIVE STEPS. NO LIES.</h2>
            </div>
          </div>
          <div className="how-grid">
            <div className="how-card">
              <span className="how-num">01</span>
              <div className="how-icon">
                <Headphones size={24} />
              </div>
              <h3>Hear both songs</h3>
              <p>Both songs play in full. You do not know who made either one, or how.</p>
            </div>
            <div className="how-card">
              <span className="how-num">02</span>
              <div className="how-icon">
                <Vote size={24} />
              </div>
              <h3>Listen to both songs, then vote</h3>
              <p>Your vote unlocks after 20 seconds on Artist A and 20 seconds on Artist B. One vote per account per battle.</p>
            </div>
            <div className="how-card">
              <span className="how-num">03</span>
              <div className="how-icon">
                <Sparkles size={24} />
              </div>
              <h3>The labels drop</h3>
              <p>AI, Hybrid, AI-Assisted, or Organic. Creator names appear. Then the chat gets loud.</p>
            </div>
            <div className="how-card">
              <span className="how-num">04</span>
              <div className="how-icon">
                <Upload size={24} />
              </div>
              <h3>Upload your song</h3>
              <p>Create a free account, upload an MP3, WAV, or M4A, and pick your genre. Your first battle is free. After that, $5 per battle.</p>
              <Link to="/upload" className="text-link how-card-link">
                Upload a song <ArrowRight size={14} />
              </Link>
            </div>
            <div className="how-card">
              <span className="how-num">05</span>
              <div className="how-icon">
                <Smartphone size={24} />
              </div>
              <h3>Install and get alerts</h3>
              <p>Add Song Face-Off to your home screen. Turn on phone or e-mail notices on Tonight. We tell you when a battle or a room night goes live.</p>
              <Link to="/tonight" className="text-link how-card-link">
                <BellRing size={14} /> Install and alert steps
              </Link>
            </div>
          </div>
          <div className="how-actions">
            <Link to="/how-it-works" className="btn btn-outline">
              How it works
            </Link>
            <Link to="/tonight" className="btn btn-gold">
              <Smartphone size={16} /> Install app and turn on alerts
            </Link>
          </div>
        </div>
      </section>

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
              <Link to="/upload" className="btn btn-gold">
                <Upload size={16} /> Upload a song
              </Link>
              <Link to="/tonight" className="btn btn-outline">
                <Radio size={16} /> See what's on tonight
              </Link>
            </div>
          </div>
        )}
      </section>

      <section className="cta-band">
        <div className="container cta-band-inner">
          <div>
            <span className="section-kicker">
              <Upload size={14} /> For creators
            </span>
            <h2 className="display cta-title">THINK YOUR SONG CAN BEAT THE ROOM?</h2>
            <p>Upload an MP3, WAV, or M4A. Declare your category honestly. We handle the loudness, duplicate scan, and the random side placement for left and right.</p>
          </div>
          <Link to="/upload" className="btn btn-gold btn-lg">
            <Upload size={19} /> Put it on stage
          </Link>
        </div>
      </section>
    </div>
  );
}
