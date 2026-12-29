import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Clock, Crown, Mic2, Music2, Play, Radio, Sparkles, Trophy } from 'lucide-react';
import { ApiError, api, countdown, errorMessage, timeAgo } from '../api';
import { useAuth } from '../auth';
import SongCover from '../components/SongCover';
import SponsorSlot from '../components/SponsorSlot';
import { socket } from '../socket';
import { CATEGORY_META, type Battle, type GenrePageData } from '../types';

function BattleRow({ battle }: { battle: Battle }) {
  const winner = battle.winnerSongId === battle.songA.id ? battle.songA : battle.winnerSongId === battle.songB.id ? battle.songB : null;
  const left = new Date(battle.endsAt).getTime() - Date.now();
  return (
    <Link to={`/battle/${battle.id}`} className="genre-battle-row card card-hover">
      <div className="genre-battle-covers">
        <SongCover coverUrl={battle.songA.coverUrl} title={battle.songA.title} genre={battle.songA.genre} size="xs" />
        <SongCover coverUrl={battle.songB.coverUrl} title={battle.songB.title} genre={battle.songB.genre} size="xs" />
      </div>
      <div className="genre-battle-info">
        <span className="battle-mode">{battle.modeLabel}</span>
        <strong>
          {battle.songA.title} vs {battle.songB.title}
        </strong>
        <small>
          {battle.status === 'live'
            ? `Live · ${battle.totalVotes} vote${battle.totalVotes === 1 ? '' : 's'} · ends in ${left > 0 ? countdown(left) : 'moments'}`
            : winner
              ? `Winner: ${winner.title} · ${battle.score?.a ?? 0}–${battle.score?.b ?? 0} vote${(battle.score?.total ?? 0) === 1 ? '' : 's'} · ${timeAgo(battle.finishedAt || battle.endsAt)}`
              : 'Battle ended'}
          {battle.openGenreUsed ? ' · Open Genre' : ''}
        </small>
      </div>
      <ArrowRight size={17} />
    </Link>
  );
}

export default function GenrePage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const { slug } = useParams();
  const [data, setData] = useState<GenrePageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [serverDown, setServerDown] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!slug) return;
    try {
      const res = await api<GenrePageData>(`/api/genres/${slug}`);
      setData(res);
      setError('');
      setServerDown(false);
    } catch (err) {
      if (!quiet) {
        setError(errorMessage(err));
        setServerDown(err instanceof ApiError && err.needsReload);
      }
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    setLoading(true);
    setData(null);
    load();
  }, [load]);

  useEffect(() => {
    const onLobby = () => load(true);
    socket.on('lobby:update', onLobby);
    socket.on('daily:update', onLobby);
    const timer = window.setInterval(() => load(true), 15000);
    return () => {
      socket.off('lobby:update', onLobby);
      socket.off('daily:update', onLobby);
      window.clearInterval(timer);
    };
  }, [load]);

  if (loading) {
    return (
      <div className="container page-narrow song-state">
        <div className="card gate-card">
          <Sparkles className="spin-slow" size={28} />
          <h1 className="display">LOADING THE GENRE STAGE…</h1>
        </div>
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="container page-narrow not-found">
        <Sparkles size={38} />
        <span className="section-kicker">{serverDown ? 'Stage not ready' : 'Genre unavailable'}</span>
        <h1 className="display">{serverDown ? 'THE STAGE IS NOT READY' : 'WE COULD NOT FIND THAT GENRE'}</h1>
        <p>{error || 'Pick one of the 13 genres.'}</p>
        {serverDown ? (
          <button type="button" className="btn btn-gold" onClick={() => { setLoading(true); setError(''); load(); }}>
            <ArrowLeft size={17} /> Try again
          </button>
        ) : (
          <Link to="/genres" className="btn btn-gold">
            <ArrowLeft size={17} /> All genres
          </Link>
        )}
      </div>
    );
  }

  const champ = data.daily.champion;
  const daily = data.daily.battle;

  return (
    <div className="stage2-page genre-page">
      <div className="container song-top">
        <Link to="/genres" className="back-link">
          <ArrowLeft size={17} /> All genres
        </Link>
      </div>
      <div className="container">
        <div className="genre-page-head card">
          <div>
            <span className="section-kicker">
              <Music2 size={14} /> Same-genre match
            </span>
            <h1 className="display genre-page-title">{data.genre}</h1>
            <p className="genre-page-blurb">{data.blurb}</p>
            <div className="genre-stats">
              <span>
                <Mic2 size={14} /> {data.stats.creators} creator{data.stats.creators === 1 ? '' : 's'}
              </span>
              <span>
                <Music2 size={14} /> {data.stats.songs} active song{data.stats.songs === 1 ? '' : 's'}
              </span>
              <span>
                <Radio size={14} /> {data.stats.liveBattles} live battle{data.stats.liveBattles === 1 ? '' : 's'}
              </span>
              <span>
                <Trophy size={14} /> {data.stats.finishedBattles} finished
              </span>
            </div>
          </div>
          <div className="genre-rule-box">
            <strong>Genre rule</strong>
            <p>
              {data.genre === 'What-cha-Wanna-call-it'
                ? 'New sound, an AI-born genre, or music that fits nowhere else. What-cha-Wanna-call-it battles What-cha-Wanna-call-it by default. Open Genre lets these creators fight anyone.'
                : `${data.genre} songs battle ${data.genre} songs by default. A creator can choose Open Genre on purpose to fight another genre.`}
            </p>
          </div>
        </div>

        <SponsorSlot placement="genre" genre={data.genre} />

        <div className="genre-layout">
          <div className="genre-main">
            <section className="card genre-daily-card">
              <div className="section-kicker">
                <Crown size={14} /> Today’s main event
              </div>
              {daily ? (
                <>
                  <div className="genre-daily-top">
                    <div>
                      <h2 className="display">{daily.title}</h2>
                      <p className="muted small">
                        {daily.songA.title} vs {daily.songB.title} · {daily.totalVotes} vote{daily.totalVotes === 1 ? '' : 's'} · ends in{' '}
                        {Math.max(0, new Date(daily.endsAt).getTime() - Date.now()) > 0
                          ? countdown(new Date(daily.endsAt).getTime() - Date.now())
                          : 'moments'}
                      </p>
                    </div>
                    <Link to={`/battle/${daily.id}`} className="btn btn-gold">
                      <Play size={16} /> Enter Daily Battle
                    </Link>
                  </div>
                  <p className="match-reason">
                    <Clock size={13} /> Daily Champion battle · same genre only · winner takes the belt for 24 hours.
                  </p>
                </>
              ) : (
                <p className="muted">No Daily Champion battle is live for {data.genre} right now. The stage clock starts one when two songs are free.</p>
              )}
              {!champ && data.daily.championHidden && (
                <p className="muted small">The Daily Champion is hidden while this blind battle is live. It returns when the battle ends.</p>
              )}
              {champ && (
                <div className={`genre-champion-banner ${champ.isCurrent ? 'current' : ''}`}>
                  <Crown size={20} />
                  <div>
                    <strong>
                      {champ.isCurrent ? 'Current Daily Champion' : 'Latest Daily Champion'}: {champ.userName}
                    </strong>
                    <span>
                      “{champ.songTitle}” · crowned {timeAgo(champ.crownedAt)}
                      {champ.isCurrent && champ.beltUntil ? ` · belt ends in ${countdown(Math.max(0, new Date(champ.beltUntil).getTime() - Date.now()))}` : ''}
                    </span>
                  </div>
                  <Link to={`/battle/${champ.battleId}`} className="btn btn-outline btn-sm">
                    See battle
                  </Link>
                </div>
              )}
            </section>

            <section>
              <div className="section-head compact">
                <div>
                  <span className="section-kicker">
                    <Radio size={14} /> Live {data.genre} battles
                  </span>
                  <h2 className="display section-title">ON STAGE NOW</h2>
                </div>
              </div>
              {data.liveBattles.length ? (
                <div className="genre-battle-list">
                  {data.liveBattles.map((b) => (
                    <BattleRow key={b.id} battle={b} />
                  ))}
                </div>
              ) : (
                <div className="empty-state card">
                  <Radio size={26} />
                  <h3>No other {data.genre} battles are live</h3>
                  <p>The Daily Champion battle is the main event. Check back or start a match from your song page.</p>
                  <div className="empty-actions">
                    {!isAdmin && (
                      <Link to="/upload" className="btn btn-gold">
                        Upload a {data.genre} song
                      </Link>
                    )}
                    <Link to="/tonight" className="btn btn-outline">
                      See what's on tonight
                    </Link>
                  </div>
                </div>
              )}
            </section>

            <section>
              <div className="section-head compact">
                <div>
                  <span className="section-kicker">
                    <Trophy size={14} /> Recent results
                  </span>
                  <h2 className="display section-title">FINISHED BATTLES</h2>
                </div>
              </div>
              {data.finishedBattles.length ? (
                <div className="genre-battle-list">
                  {data.finishedBattles.map((b) => (
                    <BattleRow key={b.id} battle={b} />
                  ))}
                </div>
              ) : (
                <div className="empty-state card">
                  <Trophy size={26} />
                  <h3>No finished {data.genre} battles yet</h3>
                  <p>Be in the room when the first one ends.</p>
                  <div className="empty-actions">
                    {!isAdmin && (
                      <Link to="/upload" className="btn btn-gold">
                        Upload a {data.genre} song
                      </Link>
                    )}
                    <Link to="/tonight" className="btn btn-outline">
                      See what's on tonight
                    </Link>
                  </div>
                </div>
              )}
            </section>
          </div>

          <aside className="genre-aside">
            <div className="card aside-card">
              <span className="section-kicker">
                <Trophy size={14} /> {data.genre} leaderboard
              </span>
              {data.topCreators.length ? (
                <ol className="leader-list">
                  {data.topCreators.map((c) => (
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
                <p className="muted small">The {data.genre} board is waiting for its first battle result.</p>
              )}
              <Link to={`/leaderboards?genre=${encodeURIComponent(data.genre)}`} className="text-link">
                Full leaderboards <ArrowRight size={14} />
              </Link>
            </div>

            <div className="card aside-card">
              <span className="section-kicker">
                <Crown size={14} /> Champion history
              </span>
              {data.champions.length ? (
                <ul className="champion-history">
                  {data.champions.map((c) => (
                    <li key={c.id}>
                      <strong>{c.userName}</strong> · “{c.songTitle}”
                      <small>{timeAgo(c.crownedAt)}</small>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted small">No Daily Champions crowned yet for {data.genre}.</p>
              )}
            </div>

            <div className="card aside-card">
              <span className="section-kicker">
                <Music2 size={14} /> Top {data.genre} songs
              </span>
              {data.topSongs.length ? (
                <div className="genre-song-list">
                  {data.topSongs.map((s) => {
                    const meta = s.category ? CATEGORY_META[s.category] : null;
                    return (
                      <Link key={s.id} to={`/song/${s.id}`} className="genre-song-row">
                        <SongCover coverUrl={s.coverUrl} title={s.title} genre={s.genre} size="xs" />
                        <span>
                          <strong>{s.title}</strong>
                          <small>
                            {s.wins || 0}W–{s.losses || 0}L{s.openGenre ? ' · Open Genre' : ''}
                            {s.category && meta ? ` · ${s.category}` : ''}
                          </small>
                        </span>
                      </Link>
                    );
                  })}
                </div>
              ) : (
                <p className="muted small">No active songs in {data.genre} yet.</p>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
