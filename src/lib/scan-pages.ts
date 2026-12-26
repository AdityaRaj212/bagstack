/** Turns a PDF into page images in the browser, and has the pages read one by one. */

/** More pages than this would cost too much to read, and take too long to wait for. */
export const MAX_SCAN_PAGES = 20;

/** An A4 page comes out about 1600 pixels wide: small print stays sharp, and the upload stays under half a megabyte or so. */
const PIXELS_PER_PAGE = 1600 * 2263;
const PAGES_AT_ONCE = 3;

export interface PageImage {
  base64: string;
  mediaType: 'image/jpeg';
}

export interface Scan {
  pageCount: number;
  /** Pages count from 1. */
  image(page: number): Promise<PageImage>;
  close(): Promise<void>;
}

/** Opens the PDF here in the browser, so a password never leaves the page. */
export async function openScan(file: Blob, password?: string): Promise<Scan> {
  // Loaded when needed: it is far bigger than the rest of the page
  const { getDocumentProxy, renderPageAsImage } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()), { password, verbosity: 0 });
  return {
    pageCount: pdf.numPages,
    async image(page) {
      const { width, height } = (await pdf.getPage(page)).getViewport({ scale: 1 });
      const scale = Math.sqrt(PIXELS_PER_PAGE / (width * height));
      const url = (await renderPageAsImage(pdf, page, { scale, format: 'jpeg', quality: 0.8, toDataURL: true })) as string;
      return { base64: url.slice(url.indexOf(',') + 1), mediaType: 'image/jpeg' };
    },
    close: () => pdf.loadingTask.destroy(),
  };
}

export interface PageFailure {
  page: number;
  error: unknown;
}

/**
 * Fills in the pages that are still null, and returns the first failure, if any. Pages that
 * were read stay filled in, so trying again only reads (and pays for) the rest.
 *
 * Later pages often don't repeat the column headings, and without them "withdrawal" and
 * "deposit" can't be told apart. So pages are read one at a time until the headings are
 * known, and every page after that gets the nearest ones printed before it.
 */
export async function readPages<P extends { columns: string[] }>(
  pages: Array<P | null>,
  read: (page: number, columns: string[]) => Promise<P>,
  onRead: () => void = () => {}
): Promise<PageFailure | null> {
  const taken = new Set<number>();
  let failure: PageFailure | null = null;
  const headingsBefore = (index: number) => pages.slice(0, index).findLast(p => p?.columns.length)?.columns ?? [];

  const work = async (goOn: () => boolean) => {
    while (!failure && goOn()) {
      const index = pages.findIndex((page, i) => !page && !taken.has(i));
      if (index < 0) return;
      taken.add(index);
      try {
        pages[index] = await read(index + 1, headingsBefore(index));
        onRead();
      } catch (error) {
        failure ??= { page: index + 1, error };
      }
    }
  };
  await work(() => !headingsBefore(pages.length).length);
  await Promise.all(Array.from({ length: PAGES_AT_ONCE }, () => work(() => true)));
  return failure;
}
