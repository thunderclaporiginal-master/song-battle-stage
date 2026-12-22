import { Music2 } from 'lucide-react';

const GENRE_GRADIENTS: Record<string, [string, string]> = {
  Pop: ['#ff3d81', '#ff9a3d'],
  'Hip-Hop': ['#8b5cf6', '#22d3ee'],
  Electronic: ['#00e5ff', '#8b5cf6'],
  Rock: ['#ef4444', '#f59e0b'],
  'R&B': ['#d946ef', '#fb7185'],
  Indie: ['#2dd4bf', '#fbbf24'],
  Country: ['#f59e0b', '#84cc16'],
  Latin: ['#fb923c', '#facc15'],
};

interface Props {
  coverUrl?: string | null;
  title: string;
  genre: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

export default function SongCover({ coverUrl, title, genre, size = 'md', className = '' }: Props) {
  const [c1, c2] = GENRE_GRADIENTS[genre] || ['#f5b942', '#e63946'];
  const initials = title
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');
  if (coverUrl) {
    return (
      <div className={`song-cover song-cover-${size} ${className}`}>
        <img src={coverUrl} alt={`${title} cover`} loading="lazy" />
      </div>
    );
  }
  return (
    <div
      className={`song-cover song-cover-${size} cover-fallback ${className}`}
      style={{ background: `radial-gradient(circle at 30% 20%, ${c1}, transparent 60%), linear-gradient(140deg, ${c2}55, #100916 70%)` }}
      aria-label={`${title} cover`}
    >
      <span className="cover-initials">{initials || <Music2 size={24} />}</span>
    </div>
  );
}
