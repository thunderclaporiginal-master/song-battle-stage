import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { api } from '../api';

export interface ActiveSponsor {
  id: number;
  name: string;
  tagline: string;
  slotType: 'homepage' | 'genre_night' | 'battle_slot' | string;
  slotLabel: string;
  genre: string | null;
  battleId: number | null;
  logoUrl: string | null;
  logoText: string;
  bannerUrl?: string | null;
  linkUrl?: string | null;
  ctaLabel: string;
  status: string;
  endsAt: string;
}

interface ActiveSponsors {
  homepage: ActiveSponsor[];
  genreNights: ActiveSponsor[];
  battleSponsors: ActiveSponsor[];
  sponsors: ActiveSponsor[];
}

interface Props {
  placement: 'home' | 'genre' | 'battle';
  genre?: string;
  battleId?: number;
  limit?: number;
}

export interface SponsorAdData {
  name: string;
  tagline?: string;
  slotType: string;
  genre?: string | null;
  logoUrl?: string | null;
  logoText?: string;
  bannerUrl?: string | null;
  ctaLabel?: string;
}

export function sponsorSlotText(s: { slotType: string; genre?: string | null }): string {
  if (s.slotType === 'genre_night') return `Genre night · ${s.genre || 'All genres'}`;
  if (s.slotType === 'battle_slot') return 'Battle sponsor';
  return 'Homepage spotlight';
}

// One sponsor card: banner image, logo, name, line, and a bold gold button.
// The whole card links to the sponsor when href is set. The same card is used
// for the live preview on /sponsors.
export function SponsorAdCard({ s, href, preview = false }: { s: SponsorAdData; href?: string | null; preview?: boolean }) {
  const cta = (s.ctaLabel || '').trim() || 'Visit sponsor';
  const body = (
    <>
      {s.bannerUrl ? (
        <span className="sponsor-banner">
          <img src={s.bannerUrl} alt={`${s.name || 'Sponsor'} promo banner`} loading="lazy" />
        </span>
      ) : (
        preview && (
          <span className="sponsor-banner sponsor-banner-empty">
            <span>Banner image preview · wide 3:1</span>
          </span>
        )
      )}
      <span className="sponsor-body">
        {s.logoUrl ? (
          <img className="sponsor-logo-img" src={s.logoUrl} alt={`${s.name || 'Sponsor'} logo`} loading="lazy" />
        ) : (
          <span className="sponsor-logo-text">{(s.logoText || s.name.slice(0, 2) || 'SP').toUpperCase()}</span>
        )}
        <span className="sponsor-text">
          <span className="sponsor-slot">{sponsorSlotText(s)}</span>
          <strong>{s.name || 'Sponsor name'}</strong>
          {s.tagline && <small>{s.tagline}</small>}
        </span>
        {(href || preview) && (
          <span className="sponsor-cta">
            {cta} <ArrowRight size={16} aria-hidden="true" />
          </span>
        )}
      </span>
    </>
  );
  if (href) {
    return (
      <a className="sponsor-card" href={href} target="_blank" rel="noopener noreferrer">
        {body}
      </a>
    );
  }
  return <div className="sponsor-card is-static">{body}</div>;
}

let cache: { at: number; data: ActiveSponsors } | null = null;

async function loadActive(force = false): Promise<ActiveSponsors> {
  if (!force && cache && Date.now() - cache.at < 20_000) return cache.data;
  const data = await api<ActiveSponsors>('/api/sponsors/active');
  cache = { at: Date.now(), data };
  return data;
}

// Clean sponsor strip shown in normal page flow. It never covers a battle.
// Every visitor sees sponsor strips, including Fan Pass holders.
export default function SponsorSlot({ placement, genre, battleId, limit = 1 }: Props) {
  const [data, setData] = useState<ActiveSponsors | null>(null);
  const tracked = useRef<Set<number>>(new Set());

  useEffect(() => {
    let active = true;
    loadActive()
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {
        // Sponsor strip is non-critical; the stage works without it.
      });
    return () => {
      active = false;
    };
  }, []);

  const shown = useMemo(() => {
    if (!data) return [];
    if (placement === 'home') return data.homepage.slice(0, limit);
    if (placement === 'genre') return data.genreNights.filter((s) => s.genre === genre).slice(0, limit);
    if (placement === 'battle') return data.battleSponsors.filter((s) => s.battleId === battleId).slice(0, limit);
    return [];
  }, [data, placement, genre, battleId, limit]);

  useEffect(() => {
    for (const s of shown) {
      if (tracked.current.has(s.id)) continue;
      tracked.current.add(s.id);
      // Count one view per visitor session, so a page reload does not inflate views.
      try {
        const key = `sbs_sp_view_${s.id}`;
        if (sessionStorage.getItem(key)) continue;
        sessionStorage.setItem(key, '1');
      } catch {
        // Private mode: still count once per page load.
      }
      api(`/api/sponsors/${s.id}/view`, { method: 'POST', body: {} }).catch(() => {});
    }
  }, [shown]);

  if (!shown.length) return null;

  return (
    <section className={`sponsor-strip sponsor-${placement}`} aria-label="Sponsor">
      <div className="container sponsor-strip-inner">
        <span className="sponsor-kicker">Sponsored · Never covers a battle</span>
        <div className="sponsor-items">
          {shown.map((s) => (
            <SponsorAdCard key={s.id} s={s} href={s.linkUrl ? `/s/${s.id}` : null} />
          ))}
        </div>
      </div>
    </section>
  );
}
