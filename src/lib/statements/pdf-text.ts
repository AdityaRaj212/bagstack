import { getDocumentProxy } from 'unpdf';
import { StatementError } from './errors';
import type { Word } from './types';

/** Far more than any statement has. They keep a hostile file from occupying the server. */
const MAX_PAGES = 200;
const MAX_WORDS = 200_000;
/** Words end at spaces. Cells printed edge to edge have none, as in "12/04/202643,192.94", but a date ends with its year. */
const WORD_END = /(\s+)|(?<=\b\d{1,2}(?:[-/.]\d{1,2}[-/.]|[- ][a-z]{3}[- ])(?:(?:19|20)\d{2}|(?!19|20)\d{2}))(?=\d)/i;

/** Every word of a PDF with its position, page by page. The only file that knows which PDF library we use. */
export async function readPdf(bytes: Uint8Array, password?: string): Promise<Word[][]> {
  const pdf = await open(bytes, password);
  try {
    if (pdf.numPages > MAX_PAGES) throw new StatementError('too_long');
    const pages: Word[][] = [];
    let count = 0;
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const toPage = page.getViewport({ scale: 1 }).transform;
      const { items } = await page.getTextContent();
      const words = items.flatMap(item => ('str' in item ? wordsOf(item, toPage) : []));
      count += words.length;
      if (count > MAX_WORDS) throw new StatementError('too_long');
      pages.push(words);
      page.cleanup();
    }
    if (pages.every(words => !words.length)) throw new StatementError('no_text');
    return pages;
  } finally {
    await pdf.loadingTask.destroy();
  }
}

async function open(bytes: Uint8Array, password?: string) {
  try {
    // The library takes ownership of the buffer it is given, so it gets a copy
    return await getDocumentProxy(new Uint8Array(bytes), { password, verbosity: 0 });
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException') throw new StatementError(password ? 'password_wrong' : 'password_needed');
    throw new StatementError('not_a_pdf');
  }
}

/** Splits a piece of text into words. Only the piece has a measured place; inside it, a space takes about half a letter. */
function wordsOf(item: { str: string; transform: number[]; width: number }, [pa, pb, pc, pd, pe, pf]: number[]): Word[] {
  const [a, b, c, d, e, f] = item.transform;
  const [right, down] = [pa * a + pc * b, pb * a + pd * b];
  // Sideways text is a watermark or a margin note, never part of the table
  if (right <= 0 || Math.abs(down) > 0.1 * right) return [];
  const y = pb * e + pd * f + pf;
  const size = Math.hypot(pa * c + pc * d, pb * c + pd * d);
  const letter = item.width / (item.str.length - (item.str.match(/\s/g)?.length ?? 0) / 2);
  const words: Word[] = [];
  let x = pa * e + pc * f + pe;
  for (const part of item.str.split(WORD_END).filter(Boolean)) {
    const blank = !part.trim();
    const x1 = x + part.length * letter * (blank ? 0.5 : 1);
    if (!blank) words.push({ text: part, y, size, x0: x, x1 });
    x = x1;
  }
  return words;
}
