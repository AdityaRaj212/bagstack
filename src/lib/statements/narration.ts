const MAX_LENGTH = 80;

const CASH_MACHINE = /^(atw|nwd|eaw|nfs|atm[\s/-]*(wdl|wdr|cash|withdrawal)|cash[\s/-]*wdl)\b/i;
/** Banks put the payment network first, then its details with one separator: "UPI-NAME-ID-...", "NEFT/ref/NAME/...". */
const NETWORK = /^(?:(?:by|to)\s+transfer-)?(?:upi|neft|imps|rtgs|mmt|bil|ach|nach|ecs|inb|mb|pos)(?:\s+(?:c|d|cr|dr))?\s*([-/*])/i;
/** Parts that name a network, a direction or nothing at all, rather than a person or a shop. */
const NOT_A_NAME = /^(upi|p2[amp]|neft|imps|rtgs|inft|onl|nucl|inward|outward|[cd]r?|na|null|(cr|dr)-[a-z]{4}|)$/i;
const REFERENCE = /^\S*\d{5,}\S*$|^[a-z]{4}0[a-z0-9]{6}$|^x{4,}\d+$/i;

/** Who a transaction was with, as far as the bank's text says. Every bank writes these by the payment networks' conventions. */
export function payeeOf(narration: string): string {
  if (CASH_MACHINE.test(narration)) return 'ATM withdrawal';
  const network = NETWORK.exec(narration);
  const payee = (network && namedIn(narration.slice(network[0].length).split(network[1]))) || withoutReferences(narration);
  return payee.slice(0, MAX_LENGTH).trim();
}

/** The first part that reads like a name. A UPI ID comes after the name, so when it comes first there is no name. */
function namedIn(parts: string[]): string | null {
  for (const part of parts.map(p => p.replace(/^[\s-]+|[\s-]+$/g, ''))) {
    if (part.includes('@')) return part.replace(/\s/g, '');
    if (/[a-z]/i.test(part) && !NOT_A_NAME.test(part) && !REFERENCE.test(part)) return part;
  }
  return null;
}

function withoutReferences(narration: string): string {
  const text = narration
    .replace(/^pos\s+/i, '')
    .replace(/\bref#?\s*\S*\d\S*/gi, '')
    .replace(/\b\d*x{3,}\d+\b|\b\d{6,}\b/gi, '')
    .replace(/[\s-]+$|^[\s-]+/g, '')
    .replace(/\s+/g, ' ');
  return text || narration;
}
