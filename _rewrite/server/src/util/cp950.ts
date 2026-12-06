/**
 * Byte length of a nickname after `WideCharToMultiByte(CP_ACP, …)` on the HK GS host (code page 950),
 * doc 09 §12.1-1. Characters representable in cp950 take 2 bytes, ASCII 1 byte, everything else is
 * replaced by the default char '?' (1 byte; a surrogate pair becomes one '?').
 *
 * The cp950 double-byte set is built once by decoding every Big5 code with Bun's WHATWG `big5`
 * TextDecoder, restricted to the ranges cp950 shares with WHATWG Big5:
 *   lead 0xA1..0xF9 (standard Big5 + the ETEN extensions F9D6..F9FE), excluding C6A1..C8FE
 *   (WHATWG maps that block to HKSCS characters; in cp950 it is EUDC → Private Use Area).
 * The few symbol-mapping differences between WHATWG Big5 and cp950 (e.g. A1C3, A1C5, A2CC) do not
 * matter here: nicknames that reach the length check are mostly CJK U+4E00..U+9FA5 / A–Z / 0–9.
 */
let dbcs: Set<number> | null = null;

function table(): Set<number> {
  if (dbcs) return dbcs;
  const s = new Set<number>();
  const dec = new TextDecoder('big5');
  for (let lead = 0xa1; lead <= 0xf9; lead++) {
    for (const [lo, hi] of [[0x40, 0x7e], [0xa1, 0xfe]] as const) {
      for (let trail = lo; trail <= hi; trail++) {
        if ((lead === 0xc6 && trail >= 0xa1) || lead === 0xc7 || lead === 0xc8) continue;
        const ch = dec.decode(Uint8Array.of(lead, trail));
        if (ch.length === 1 && ch !== '\ufffd') s.add(ch.charCodeAt(0));
      }
    }
  }
  return (dbcs = s);
}

export function cp950ByteLength(s: string): number {
  const t = table();
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 1; i++; }
    else n += t.has(c) ? 2 : 1;
  }
  return n;
}

/** CP_ACP length for the configured `nickname.codepage` (cp950 default; utf8 for testing other hosts). */
export function acpByteLength(s: string, codepage: string): number {
  if (codepage === 'utf8') return Buffer.byteLength(s, 'utf8');
  return cp950ByteLength(s);
}
