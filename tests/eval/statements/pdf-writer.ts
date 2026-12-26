import { createHash } from 'node:crypto';

/**
 * A tiny PDF writer for made-up statements: positioned text, several pages and an
 * optional password. It exists so the parser is tested on real PDF bytes without
 * adding a dependency or committing anyone's statement.
 */

// Advance widths of Helvetica for the characters from space to '~', in 1/1000 em
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556,
  556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

export function textWidth(text: string, size: number): number {
  return [...text].reduce((sum, ch) => sum + (HELVETICA[ch.charCodeAt(0) - 32] ?? 556), 0) * (size / 1000);
}

export interface TextOptions {
  size?: number;
  align?: 'left' | 'right' | 'center';
  /** Degrees anticlockwise; used for watermarks. */
  angle?: number;
}

export class PdfWriter {
  private readonly pages: string[][] = [];

  constructor(
    readonly width = 595,
    readonly height = 842
  ) {}

  addPage(): this {
    this.pages.push([]);
    return this;
  }

  /** y is measured down from the top of the page, like the eye reads it. */
  text(x: number, y: number, value: string, { size = 8, align = 'left', angle = 0 }: TextOptions = {}): this {
    const shift = align === 'left' ? 0 : textWidth(value, size) * (align === 'right' ? 1 : 0.5);
    const rad = (angle * Math.PI) / 180;
    const [cos, sin] = [Math.cos(rad), Math.sin(rad)].map(n => n.toFixed(4));
    const escaped = value.replace(/[\\()]/g, ch => `\\${ch}`);
    this.pages[this.pages.length - 1].push(
      `BT /F1 ${size} Tf ${cos} ${sin} ${angle ? (-Number(sin)).toFixed(4) : '0'} ${cos} ${(x - shift).toFixed(2)} ${(this.height - y).toFixed(2)} Tm (${escaped}) Tj ET`
    );
    return this;
  }

  bytes({ password }: { password?: string } = {}): Uint8Array {
    const lock = password === undefined ? null : new Lock(password);
    const objects: Buffer[] = [];
    const add = (body: string | Buffer) => objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'));

    const pageIds = this.pages.map((_, i) => 4 + i * 2);
    add('<< /Type /Catalog /Pages 2 0 R >>');
    add(`<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    this.pages.forEach((ops, i) => {
      add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.width} ${this.height}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[i] + 1} 0 R >>`);
      const plain = Buffer.from(ops.join('\n'), 'latin1');
      const data = lock ? lock.encrypt(plain, pageIds[i] + 1) : plain;
      add(Buffer.concat([Buffer.from(`<< /Length ${data.length} >>\nstream\n`), data, Buffer.from('\nendstream')]));
    });
    if (lock) add(lock.dictionary());

    const parts = [Buffer.from('%PDF-1.4\n')];
    let offset = parts[0].length;
    const offsets = objects.map((body, i) => {
      const at = offset;
      const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
      parts.push(chunk);
      offset += chunk.length;
      return at;
    });
    const xref = offsets.map(at => `${String(at).padStart(10, '0')} 00000 n \n`).join('');
    const security = lock ? ` /Encrypt ${objects.length} 0 R /ID [<${lock.id.toString('hex')}> <${lock.id.toString('hex')}>]` : '';
    parts.push(
      Buffer.from(
        `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${security} >>\nstartxref\n${offset}\n%%EOF\n`
      )
    );
    return new Uint8Array(Buffer.concat(parts));
  }
}

const md5 = (...parts: Buffer[]) => createHash('md5').update(Buffer.concat(parts)).digest();

function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  let i = 0;
  let j = 0;
  return Buffer.from(
    data.map(byte => {
      i = (i + 1) & 255;
      j = (j + s[i]) & 255;
      [s[i], s[j]] = [s[j], s[i]];
      return byte ^ s[(s[i] + s[j]) & 255];
    })
  );
}

/** The PDF standard security handler, revision 3 (128-bit RC4), as banks' statement tools commonly apply it. */
class Lock {
  private static readonly PAD = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');
  private static readonly PERMISSIONS = -44;
  readonly id = md5(Buffer.from('bagstack sample'));
  private readonly owner: Buffer;
  private readonly key: Buffer;

  constructor(password: string) {
    const padded = Buffer.concat([Buffer.from(password, 'latin1'), Lock.PAD]).subarray(0, 32);
    this.owner = Lock.scramble(Lock.stretch(md5(padded)), padded);
    const permissions = Buffer.alloc(4);
    permissions.writeInt32LE(Lock.PERMISSIONS);
    this.key = Lock.stretch(md5(padded, this.owner, permissions, this.id));
  }

  private static stretch(hash: Buffer): Buffer {
    for (let i = 0; i < 50; i++) hash = md5(hash);
    return hash;
  }

  private static scramble(key: Buffer, data: Buffer): Buffer {
    for (let i = 0; i < 20; i++) data = rc4(Buffer.from(key.map(b => b ^ i)), data);
    return data;
  }

  encrypt(data: Buffer, objectId: number): Buffer {
    return rc4(md5(this.key, Buffer.from([objectId & 255, (objectId >> 8) & 255, 0, 0, 0])), data);
  }

  dictionary(): string {
    const user = Buffer.concat([Lock.scramble(this.key, md5(Lock.PAD, this.id)), Buffer.alloc(16)]);
    return `<< /Filter /Standard /V 2 /R 3 /Length 128 /P ${Lock.PERMISSIONS} /O <${this.owner.toString('hex')}> /U <${user.toString('hex')}> >>`;
  }
}
