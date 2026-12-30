import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Award, Crown, Headphones, Sparkles, Trophy, Vote } from '../components/icons';
import { api, errorMessage, timeAgo } from '../api';
import PageArt from '../components/PageArt';
import type { LeaderboardData, LeaderRow } from '../types';

function CreatorBoard({ title, subtitle, rows, icon }: { title: string; subtitle: string; rows: LeaderRow[]; icon: ReactNode }) {
  return (
    <div className="card leaderboard-card">
      <div className="leaderboard-head">
        <span className="section-kicker">
          {icon} {subtitle}
        </span>
        <h3 className="display">{title}</h3>
      </div>
      {rows.length ? (
        <div className="leader-table">
          {rows.map((r) => (
            <Link key={`${title}-${r.userId}`} to={`/u/${r.userId}`} className="leader-row">
              <span className={`leader-rank rank-${r.rank}`}>{r.rank}</span>
              <span className="leader-avatar" style={{ background: r.accentColor }}>
                {r.avatarUrl ? <img src={r.avatarUrl} alt="" /> : r.name.slice(0, 1)}
              </span>
              <span className="leader-info">
                <strong>{r.name}</strong>
                <small>
                  @{r.handle} · {r.wins ?? 0}W–{r.losses ?? 0}L{r.championTitles ? ` · ${r.championTitles} title${r.championTitles === 1 ? '' : 's'}` : ''}
                </small>
              </span>
              <span className="leader-pts">
                <strong>{r.score ?? 0}</strong>
                <small>pts</small>
              </span>
            </Link>
          ))}
        </div>
      ) : (
        <p className="muted small">No finished battles on this board yet.</p>
      )}
    </div>
  );
}

function VoterBoard({ title, subtitle, rows, mode, icon }: { title: string; subtitle: string; rows: LeaderRow[]; mode: 'voter' | 'ear'; icon: ReactNode }) {
  return (
    <div className="card leaderboard-card">
      <div className="leaderboard-head">
        <span className="section-kicker">
          {icon} {subtitle}
        </span>
        <h3 className="display">{title}</h3>
      </div>
      {rows.length ? (
        <div className="leader-table">
          {rows.map((r) => (
            <Link key={`${mode}-${r.userId}`} to={`/u/${r.userId}`} className="leader-row">
              <span className={`leader-rank rank-${r.rank}`}>{r.rank}</span>
              <span className="leader-avatar" style={{ background: r.accentColor }}>
                {r.avatarUrl ? <img src={r.avatarUrl} alt="" /> : r.name.slice(0, 1)}
              </span>
              <span className="leader-info">
                <strong>{r.name}</strong>
                <small>
                  @{r.handle} ·{' '}
                  {mode === 'voter'
                    ? `${r.votesCast ?? 0} vote${(r.votesCast ?? 0) === 1 ? '' : 's'} cast · ${r.correctCalls ?? 0} call${(r.correctCalls ?? 0) === 1 ? '' : 's'} right`
                    : `${r.correct ?? 0}/${r.total ?? 0} right · ${r.accuracy ?? 0}% accuracy`}
                </small>
              </span>
              <span className="leader-pts">
                <strong>{mode === 'voter' ? r.voterPoints ?? 0 : r.bestEarPoints ?? 0}</strong>
                <small>pts</small>
              </span>
            </Link>
          ))}
        </div>
      ) : (
        <p className="muted small">{mode === 'voter' ? 'No votes cast yet.' : 'No cross-group AI group vs Organic calls yet.'}</p>
      )}
    </div>
  );
}

export default function Leaderboards() {
  const [genre, setGenre] = useState('');
  const [category, setCategory] = useState('');
  const [data, setData] = useState<LeaderboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const params = new URLSearchParams();
    if (genre) params.set('genre', genre);
    if (category) params.set('category', category);
    if (params.toString()) window.history.replaceState(null, '', `/leaderboards?${params.toString()}`);
    else window.history.replaceState(null, '', '/leaderboards');
    let active = true;
    setLoading(true);
    api<LeaderboardData>(`/api/leaderboards?${params.toString()}`)
      .then((res) => {
        if (active) {
          setData(res);
          setError('');
        }
      })
      .catch((err) => {
        if (active) setError(errorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [genre, category]);

  const genres = data?.genres || [];
  const categories = data?.categories || [];

  return (
    <div className="container section stage2-page">
      <div className="section-head">
        <div>
          <span className="section-kicker">
            <Trophy size={14} /> Leaderboards
          </span>
          <h2 className="display section-title">THE BOARDS</h2>
        </div>
        <p className="section-sub">Every finished battle updates the boards automatically.</p>
        <PageArt name="boards" />
      </div>

      <div className="notice notice-info">
        <Sparkles size={15} />
        <span>Boards by genre, category, top voters and Best Ear.</span>
      </div>

      <div className="filter-block">
        <div className="filter-label">Genre</div>
        <div className="chip-row">
          <button type="button" className={`filter-chip ${genre === '' ? 'active' : ''}`} onClick={() => setGenre('')}>
            All genres
          </button>
          {genres.map((g) => (
            <button key={g} type="button" className={`filter-chip ${genre === g ? 'active' : ''}`} onClick={() => setGenre(g)}>
              {g}
            </button>
          ))}
        </div>
        <div className="filter-label">Category</div>
        <div className="chip-row">
          <button type="button" className={`filter-chip ${category === '' ? 'active' : ''}`} onClick={() => setCategory('')}>
            All categories
          </button>
          {categories.map((c) => (
            <button key={c} type="button" className={`filter-chip ${category === c ? 'active' : ''}`} onClick={() => setCategory(c)}>
              {c}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {loading || !data ? (
        <div className="leaderboard-grid">
          {[0, 1, 2, 3].map((i) => (
            <div className="card skeleton-card" key={i}>
              <div className="skeleton skeleton-line wide" />
              <div className="skeleton skeleton-line" />
              <div className="skeleton skeleton-line" />
            </div>
          ))}
        </div>
      ) : (
        <>
          <p className="muted small board-updated">
            <Sparkles size={13} /> Updated {timeAgo(data.updatedAt)} · {genre || 'All genres'} · {category || 'All categories'}
          </p>
          {data.weeklyWinner && (
            <div className="notice notice-gold" role="status">
              <Award size={15} />
              <span>
                <strong>Best Ear of the Week:</strong>{' '}
                <Link to={`/u/${data.weeklyWinner.userId}`} className="text-link">
                  {data.weeklyWinner.name}
                </Link>{' '}
                · {data.weeklyWinner.correct}/{data.weeklyWinner.total} right · week of {data.weeklyWinner.week}. Badge earned.
              </span>
            </div>
          )}
          <div className="leaderboard-grid">
            <CreatorBoard
              title={genre ? `${genre.toUpperCase()} BOARD` : 'TOP CREATORS'}
              subtitle={category ? `${category} · creator points` : 'Creator points'}
              rows={data.genreLeaders}
              icon={<Crown size={14} />}
            />
            <CreatorBoard
              title={category ? `${category.toUpperCase()} BOARD` : 'CATEGORY BOARD'}
              subtitle={category ? 'Category standings' : 'All categories'}
              rows={data.categoryLeaders}
              icon={<Award size={14} />}
            />
            <VoterBoard title="TOP VOTERS" subtitle="Earned by voting and calling winners" rows={data.topVoters} mode="voter" icon={<Vote size={14} />} />
            <VoterBoard
              title="BEST EAR · THIS WEEK"
              subtitle={`Resets ${data.bestEarWeek?.resetsLabel || 'Monday 12:00 AM Central'}`}
              rows={data.bestEarsWeekly || []}
              mode="ear"
              icon={<Headphones size={14} />}
            />
            <VoterBoard title="BEST EAR · ALL TIME" subtitle="AI group vs Organic calls" rows={data.bestEars} mode="ear" icon={<Headphones size={14} />} />
          </div>

          <section className="genre-summary-section">
            <div className="section-head compact">
              <div>
                <span className="section-kicker">
                  <Sparkles size={14} /> Genre snapshots
                </span>
                <h3 className="display section-title">EVERY GENRE BOARD</h3>
              </div>
            </div>
            <div className="genre-summary-grid">
              {data.genreSummaries.map((g) => (
                <Link key={g.genre} to={`/genres/${g.slug}`} className="card genre-summary-card">
                  <strong>{g.genre}</strong>
                  <span>
                    {g.topCreator ? `#1 ${g.topCreator.name} · ${g.topCreator.score} pts` : 'No results yet'}
                  </span>
                  <small>{g.champion ? `Champion: ${g.champion.userName}${g.champion.isCurrent ? ' (current)' : ''}` : 'No Daily Champion yet'}</small>
                </Link>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
