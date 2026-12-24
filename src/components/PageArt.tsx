// Decorative poster tile cropped from the Sheet 2 graphic sheet.
// Each page shows its own tile. Alt text is empty on purpose: the tile text repeats the page heading.
export default function PageArt({ name, className = '' }: { name: string; className?: string }) {
  return (
    <figure className={`page-art ${className}`.trim()}>
      <img src={`/graphics/${name}.jpg`} alt="" loading="lazy" decoding="async" />
    </figure>
  );
}
