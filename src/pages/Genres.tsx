import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Crown, Mic2, Music2, Radio, Sparkles } from 'lucide-react';
import { api, errorMessage } from '../api';
import PageArt from '../components/PageArt';
import { CATEGORIES_RULE, VOTE_RULE } from '../ruleCopy';
import type { GenreOverview } from '../types';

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

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export default function Genres() {
  const [genres, setGenres] = useState<GenreOverview[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api<{ genres: GenreOverview[] }>('/api/genres')
      .then((res) => {
        if (active) setGenres(res.genres);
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
  }, []);

  const activeGenres = genres.filter(genreIsActive);
  const hasActiveGenres = activeGenres.length > 0;
  const mainGenres = hasActiveGenres ? sortActiveGenres(activeGenres) : genres;
  const emptyGenres = hasActiveGenres ? genres.filter((g) => !genreIsActive(g)) : [];

  return (
    <div className="container section stage2-page">
      <div className="section-head">
        <div>
          <span className="section-kicker">
            <Sparkles size={14} /> Same-genre match
          </span>
          <h2 className="display section-title">13 GENRES. ONE RULE.</h2>
        </div>
        <p className="section-sub">
          Every song battles its own genre by default. Open Genre is a choice, never a force. What-cha-Wanna-call-it battles What-cha-Wanna-call-it by default.
        </p>
        <PageArt name="genres" />
      </div>

      <div className="notice notice-info">
        <Sparkles size={15} />
        <span>
          <strong>Vote rule:</strong> {VOTE_RULE}
        </span>
      </div>
      <div className="notice notice-gold">
        <Sparkles size={15} />
        <span>{CATEGORIES_RULE} The label stays hidden until you vote or the battle ends.</span>
      </div>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {loading ? (
        <div className="genre-grid">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div className="card skeleton-card" key={i}>
              <div className="skeleton skeleton-line wide" />
              <div className="skeleton skeleton-line" />
            </div>
          ))}
        </div>
      ) : (
        <>
        {mainGenres.length > 0 && (
        <div className="genre-grid">
          {mainGenres.map((g) => (
            <div key={g.genre} className="card genre-card">
              <div className="genre-card-head">
                <h3 className="display">{g.genre}</h3>
                {g.dailyBattleId && (
                  <span className="live-pill">
                    <span className="live-dot" /> Live
                  </span>
                )}
              </div>
              <p className="genre-blurb">{g.blurb}</p>
              {(g.stats.creators > 0 || g.stats.songs > 0 || g.stats.liveBattles > 0) && (
                <div className="genre-stats">
                  {g.stats.creators > 0 && (
                    <span>
                      <Mic2 size={13} /> {plural(g.stats.creators, 'creator', 'creators')}
                    </span>
                  )}
                  {g.stats.songs > 0 && (
                    <span>
                      <Music2 size={13} /> {plural(g.stats.songs, 'song', 'songs')}
                    </span>
                  )}
                  {g.stats.liveBattles > 0 && (
                    <span>
                      <Radio size={13} /> {plural(g.stats.liveBattles, 'live battle', 'live battles')}
                    </span>
                  )}
                </div>
              )}
              {g.champion ? (
                <Link to={`/u/${g.champion.userId}`} className="genre-champion">
                  <Crown size={15} />
                  <span>
                    {g.champion.isCurrent ? 'Champion: ' : 'Past Champion: '}
                    <strong>{g.champion.userName}</strong> · “{g.champion.songTitle}”
                  </span>
                </Link>
              ) : g.championHidden ? (
                <p className="genre-champion muted">Champion hidden while the battle is live.</p>
              ) : (
                <p className="genre-champion muted">No Daily Champion crowned yet.</p>
              )}
              <div className="genre-card-foot">
                {!g.championHidden && g.topCreator && (!g.champion || g.topCreator.name !== g.champion.userName) && (
                  <span className="muted small">Top creator: {g.topCreator.name}</span>
                )}
                <Link to={`/genres/${g.slug}`} className="btn btn-outline btn-sm genre-open-btn" aria-label={`Open ${g.genre}`}>
                  Open {g.genre} <ArrowRight size={14} />
                </Link>
              </div>
            </div>
          ))}
        </div>
        )}
        {emptyGenres.length > 0 && (
          <details className="more-genres" style={{ marginTop: 18 }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>More genres</summary>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 14px', marginTop: 12 }}>
              {emptyGenres.map((g) => (
                <Link key={g.genre} to={`/genres/${g.slug}`} className="text-link">
                  {g.genre} <ArrowRight size={13} />
                </Link>
              ))}
            </div>
          </details>
        )}
        </>
      )}
    </div>
  );
}
