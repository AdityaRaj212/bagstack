import type { ContentPart, LlmProvider } from './provider';
import { EXTRACTION_SYSTEM, extractionUserText } from './prompts';
import type { ScanPage } from './scan-reader';
import { ExtractionSchema, type Extraction } from './schemas';

export type SourceKind = 'statement' | 'receipt';

export type ImportSource =
  | { format: 'text'; text: string }
  | { format: 'pdf'; base64: string }
  | { format: 'image'; base64: string; mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' }
  /** A scanned statement whose pages have each been read already. */
  | { format: 'scan'; pages: ScanPage[] };

/** Stored as the provider of imports that our own statement parser read. */
export const PARSER = 'parser';

export interface ReadDocument {
  extraction: Extraction;
  /** Who read it. Kept with the import and shown to the user. */
  provider: string;
  model: string;
  /** The bank's own text for each row, from readers that keep it apart from the merchant. */
  narrations?: string[];
}

/** Turns a document into proposed transactions. Whoever reads it, the proposals go through the same checks and review. */
export interface DocumentReader {
  read(kind: SourceKind, source: ImportSource): Promise<ReadDocument>;
}

const MAX_TEXT_CHARS = 200_000;

/** Has a model read the document. */
export class ModelReader implements DocumentReader {
  constructor(private readonly provider: LlmProvider) {}

  async read(kind: SourceKind, source: ImportSource): Promise<ReadDocument> {
    if (source.format === 'scan') throw new Error('These pages have been read already');
    if (source.format === 'text' && source.text.length > MAX_TEXT_CHARS) {
      throw new Error(`Document too large (max ${MAX_TEXT_CHARS} characters)`);
    }
    if (source.format !== 'text' && !this.provider.supportsBinaryInput) {
      throw new Error('PDF and image imports need a model provider. Paste the statement text or a CSV instead.');
    }

    const content: ContentPart[] =
      source.format === 'text'
        ? [{ type: 'text', text: extractionUserText(kind, source.text) }]
        : [
            source.format === 'pdf'
              ? { type: 'pdf', base64: source.base64 }
              : { type: 'image', mediaType: source.mediaType, base64: source.base64 },
            { type: 'text', text: extractionUserText(kind) },
          ];

    const response = await this.provider.generateStructured({
      task: 'extract',
      system: EXTRACTION_SYSTEM,
      content,
      schema: ExtractionSchema,
    });
    return { extraction: ExtractionSchema.parse(response.data), provider: this.provider.name, model: response.model };
  }
}
