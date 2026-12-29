// Song pages show only the section names from lyric tags.
// Prompt tags such as [Final Chorus – full energy, confident delivery] show as [Final Chorus].
// Tags with no section name, such as [Whispered] or [Brief pause], are hidden.

const SECTION_TAG =
  /\b(?:(?:final|dual|double)\s+)?(?:pre[\s-]?chorus|post[\s-]?chorus|chorus|verse|intro|hook|refrain|bridge|breakdown|drop|interlude|instrumental|solo|outro|ending|finale|tag|vamp|coda|turnaround|part|section)(?:\s+\d+(?!\s*[x×]))?/i;

function sectionName(inner: string): string | null {
  const match = inner.trim().match(SECTION_TAG);
  if (!match) return null;
  const text = match[0].replace(/\s+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function publicLyrics(raw: string): string {
  if (!raw) return '';
  const lines = String(raw).replace(/\r\n?/g, '\n').split('\n');
  // Drop a leading "Suno Custom Lyrics" header line. The rest of the lyrics stay unchanged.
  const firstText = lines.findIndex((line) => line.trim() !== '');
  if (firstText >= 0 && /^suno custom lyrics[:\s-]*$/i.test(lines[firstText].trim())) lines.splice(firstText, 1);
  const out: string[] = [];
  for (const sourceLine of lines) {
    const line = sourceLine
      .replace(/\[([^\[\]\n]+)\]/g, (_tag, inner: string) => {
        const name = sectionName(inner);
        return name ? `[${name}]` : '';
      })
      .replace(/[ \t]+/g, ' ')
      .trim();
    if (!line) continue;
    if (/^\[[^\]]+\]$/.test(line) && out.length && out[out.length - 1] !== '') out.push('');
    out.push(line);
  }
  return out.join('\n').trim();
}
