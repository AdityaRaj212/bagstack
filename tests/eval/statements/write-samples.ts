import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BAD_SAMPLES, lockedStatement, SAMPLES, sbiTwoAccounts, scan, unknownBank } from './samples';

/** Writes the made-up statements as PDF files, to try the import page with. */
const folder = process.argv[2];
if (!folder) {
  console.error('Usage: npm run eval:statements -- <folder>');
  process.exit(1);
}
const files: Record<string, Uint8Array> = {
  ...Object.fromEntries([...SAMPLES, ...BAD_SAMPLES].map(sample => [sample.id, sample.pdf])),
  'locked-password-SAMP0101': lockedStatement('SAMP0101'),
  'no-year-printed': unknownBank({ years: false }).pdf,
  'two-accounts': sbiTwoAccounts(),
  scan: scan(),
};
mkdirSync(folder, { recursive: true });
for (const [name, pdf] of Object.entries(files)) writeFileSync(join(folder, `${name}.pdf`), pdf);
console.log(`Wrote ${Object.keys(files).length} made-up statements to ${folder}`);
