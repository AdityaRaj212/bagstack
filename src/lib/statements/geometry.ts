import type { Line, Span, Word } from './types';
import { readFigure, readMarker } from './values';

export const width = (s: Span) => s.x1 - s.x0;
export const centre = (s: Span) => (s.x0 + s.x1) / 2;
/** How far two stretches overlap; negative when there is a gap between them. */
export const overlap = (a: Span, b: Span) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
/** Whether at least half of the narrower one lies under the other. */
export const aligned = (a: Span, b: Span) => overlap(a, b) >= 0.5 * Math.min(width(a), width(b));
export const spanOf = (spans: Span[]): Span => ({ x0: Math.min(...spans.map(s => s.x0)), x1: Math.max(...spans.map(s => s.x1)) });

export const textOf = (words: Word[]) => words.map(w => w.text).join(' ');
/** Only the letters, so that spacing, case and punctuation don't matter when comparing labels. */
export const letters = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '');

/** Groups words that share a baseline into lines, top to bottom. */
export function toLines(words: Word[]): Line[] {
  const lines: Line[] = [];
  for (const word of [...words].sort((a, b) => a.y - b.y || a.x0 - b.x0)) {
    const line = lines.at(-1);
    if (line && word.y - line.y <= 0.35 * Math.min(line.size, word.size)) {
      line.words.push(word);
      line.size = Math.max(line.size, word.size);
    } else {
      lines.push({ y: word.y, size: word.size, words: [word] });
    }
  }
  for (const line of lines) line.words = joinFigures(line.words.sort((a, b) => a.x0 - b.x0));
  return lines;
}

const BEFORE_FIGURE = /^(rs\.?|inr|[^\w\s.,)*:/]|c)$/i;

/** Makes one word of a figure whose currency sign, minus or Dr/Cr is printed as a separate word. It stands where the figure does. */
function joinFigures(words: Word[]): Word[] {
  const joined: Word[] = [];
  for (const word of words) {
    const previous = joined.at(-1);
    const gap = previous ? (word.x0 - previous.x1) / word.size : Infinity;
    const text = `${previous?.text} ${word.text}`;
    if (previous && gap < 0.6 && BEFORE_FIGURE.test(previous.text) && readFigure(word.text)) joined[joined.length - 1] = { ...word, text, x0: previous.x0 };
    else if (previous && gap < 1.2 && readMarker(word.text) && readFigure(previous.text)?.marker === null) joined[joined.length - 1] = { ...previous, text };
    else joined.push(word);
  }
  return joined;
}
