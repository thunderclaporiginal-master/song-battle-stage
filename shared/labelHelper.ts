// Small label helper for the song upload picker. It only suggests a label.
// The creator can still pick any label, and the server never rejects a label because of the helper.
// The app keeps the four labels: AI, Hybrid, AI-Assisted, Organic.

export const LABEL_QUESTION = 'How was this song made?';
export const LABEL_QUESTION_HINT = 'Select the option that best matches your creative process.';

export type LabelOptionId = 'human' | 'assisted' | 'hybrid' | 'mostly_ai' | 'ai';

export const LABEL_OPTIONS: Array<{
  id: LabelOptionId;
  title: string;
  text: string;
  category: 'AI' | 'Hybrid' | 'AI-Assisted' | 'Organic';
}> = [
  {
    id: 'human',
    title: '100% Human-Made',
    text: 'I wrote, performed, and produced everything myself with no AI tools.',
    category: 'Organic',
  },
  {
    id: 'assisted',
    title: 'Human-Led (AI-Assisted)',
    text: 'I created all main parts (lyrics, vocals, music). AI only helped with polish like tuning, timing, or mixing.',
    category: 'AI-Assisted',
  },
  {
    id: 'hybrid',
    title: 'Hybrid (Human + AI)',
    text: 'Both I and AI made core parts: for example, my real vocals and lyrics over an AI beat, or AI vocals on my music.',
    category: 'Hybrid',
  },
  {
    id: 'mostly_ai',
    title: 'Mostly AI (Human Lyrics)',
    text: 'I wrote the original lyrics. AI made the music, melody, and vocals.',
    category: 'AI',
  },
  {
    id: 'ai',
    title: '100% AI-Generated',
    text: 'AI made the whole track (music, vocals, and lyrics) from prompts.',
    category: 'AI',
  },
];

// One short example for each locked label. Used only in the "Not sure?" panel.
export const LABEL_EXAMPLES: Record<string, string> = {
  AI: 'Example: you type a prompt and AI makes the beat and the vocals.',
  Hybrid: 'Example: an AI beat and hook, with your own written and sung verses.',
  'AI-Assisted': 'Example: you sing and play your song, and AI helps tune the vocals and fix timing.',
  Organic: 'Example: you wrote, played, and recorded every part with no AI tools.',
};

// Returns the label suggested by one answer, or null if the answer is missing or unknown.
export function suggestedLabel(answer: string | null | undefined): string | null {
  const option = LABEL_OPTIONS.find((o) => o.id === answer);
  return option ? option.category : null;
}

// Returns a private review note when the creator kept a label that differs from the suggestion.
// Returns null when the question was skipped or when the creator used the suggested label.
export function labelNoteFor(answer: string | null | undefined, chosenCategory: string): string | null {
  const option = LABEL_OPTIONS.find((o) => o.id === answer);
  if (!option || option.category === chosenCategory) return null;
  return `Label question: "${LABEL_QUESTION}" Answer: "${option.title}" (${option.text}). Suggested ${option.category}, creator chose ${chosenCategory}.`;
}
