import { formatRupees } from '@restaurant-saas/pricing';

const NON_ASCII_REGEX = /[^\x20-\x7E]/;

const DEVANAGARI_MAP: Record<string, string> = {
  अ: 'a', आ: 'aa', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo', ऋ: 'ri',
  ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au',
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'ng',
  च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'ny',
  ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n',
  त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
  प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm',
  य: 'y', र: 'r', ल: 'l', व: 'v', श: 'sh', ष: 'sh', स: 's', ह: 'h',
  क्ष: 'ksh', त्र: 'tr', ज्ञ: 'gy',
  'ा': 'a', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ं': 'n', 'ः': 'h', 'ँ': 'n',
  '्': '', '़': '', '।': '.',
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
  '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
};

export function hasNonAscii(value: string): boolean {
  return NON_ASCII_REGEX.test(value);
}

/**
 * Formats non-negative integer paise as decimal rupees without a currency symbol
 * (e.g. 20000 -> "200.00") using BigInt arithmetic only.
 */
export function formatPlainPaise(paise: number): string {
  if (!Number.isSafeInteger(paise) || paise < 0) {
    throw new RangeError(`Expected non-negative safe integer paise, received: ${String(paise)}`);
  }
  const big = BigInt(paise);
  const whole = big / 100n;
  const frac = big % 100n;
  return `${whole.toString()}.${frac.toString().padStart(2, '0')}`;
}

/**
 * Formats signed integer paise (e.g. roundOffPaise) with explicit + or - sign.
 */
export function formatSignedPaise(paise: number): string {
  if (!Number.isSafeInteger(paise)) {
    throw new RangeError(`Expected safe integer paise, received: ${String(paise)}`);
  }
  if (paise < 0) {
    return `-${formatPlainPaise(-paise)}`;
  }
  if (paise > 0) {
    return `+${formatPlainPaise(paise)}`;
  }
  return '0.00';
}

/**
 * Formats currency using @restaurant-saas/pricing formatRupees for HTML,
 * or ASCII "Rs." for ESC/POS thermal printers.
 */
export function formatCurrencyHtml(paise: number): string {
  return formatRupees(paise);
}

export function formatCurrencyEscPos(paise: number): string {
  return `Rs.${formatPlainPaise(paise)}`;
}

/**
 * Formats basis points as percentage string (500 -> "5%", 250 -> "2.5%").
 */
export function formatRateBp(rateBp: number): string {
  const big = BigInt(rateBp);
  const whole = big / 100n;
  const rem = big % 100n;
  if (rem === 0n) {
    return `${whole.toString()}%`;
  }
  const frac = rem.toString().padStart(2, '0').replace(/0+$/, '');
  return `${whole.toString()}.${frac}%`;
}

/**
 * Formats a UTC Date/ISO timestamp in Asia/Kolkata (IST).
 */
export function formatIstDateTime(input: Date | string): string {
  const date = input instanceof Date ? input : new Date(input);
  const formatted = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
  return `${formatted} IST`;
}

/**
 * Resolves a thermal-printer-safe ASCII string.
 * If the primary text contains non-ASCII characters and an English name is provided,
 * uses the English name; otherwise transliterates Devanagari and replaces remaining non-ASCII.
 */
export function toEscPosSafeText(text: string, englishFallback?: string | null): string {
  if (!hasNonAscii(text)) {
    return text;
  }
  if (englishFallback && englishFallback.trim().length > 0 && !hasNonAscii(englishFallback)) {
    return englishFallback.trim();
  }

  let out = '';
  for (const ch of text) {
    if (!hasNonAscii(ch)) {
      out += ch;
    } else if (ch in DEVANAGARI_MAP) {
      out += DEVANAGARI_MAP[ch];
    } else {
      out += '?';
    }
  }
  return out;
}
