/**
 * KODBC string filters (Common/ODBC/Odbc.cpp L1132–1290, HK-active entries; doc 07 §5).
 */
const INVALID_MARK = ["'", '"', ';', '--', ' ', '\u3000', '\t', ',', '`', '^', '&', '*', '+', '=', '|', '{', '}', ':', '?', '<', '>', '♪'];
const INVALID_MARK_MACHINE_ID = ["'", '"', ';', '--', ' ', '\u3000', '\t', ',', '~', '`', '@', '^', '&', '*', '-', '|', '{', '}', '[', ']', ':', '?', '<', '>', '.', '♪'];

/** KODBC::IsInvalidMarkIn */
export function isInvalidMarkIn(s: string): boolean { return INVALID_MARK.some(m => s.includes(m)); }
/** KODBC::IsInvalidMarkInForMachineID */
export function isInvalidMarkInForMachineID(s: string): boolean { return INVALID_MARK_MACHINE_ID.some(m => s.includes(m)); }

/**
 * KUserSecurityManager::CheckValidMachineID (UserSecurityManager.cpp L81; doc 09 §11.2 step 4).
 * MachineID = base64 of 16 bytes; hash d[14..15] (LE) must equal Σ_{i=0..5} LE16(d[2i..]) × (i+3) mod 65536.
 */
export function checkValidMachineID(s: string): boolean {
  if (s.length < 16) return false;
  const d = Buffer.from(s, 'base64');
  const le16 = (o: number) => (d[o] ?? 0) | ((d[o + 1] ?? 0) << 8);
  const stored = d.length >= 16 ? le16(14) : 0;
  let made = 0;
  if (d.length >= 16) for (let i = 0; i < 6; i++) made = (made + le16(2 * i) * (i + 3)) & 0xffff;
  return stored === made;
}

/** Build a valid MachineID (test client / tools). */
export function makeMachineID(seed: Uint8Array): string {
  const d = new Uint8Array(16);
  d.set(seed.subarray(0, 14));
  let h = 0;
  for (let i = 0; i < 6; i++) h = (h + (d[2 * i]! | (d[2 * i + 1]! << 8)) * (i + 3)) & 0xffff;
  d[14] = h & 0xff; d[15] = h >> 8;
  return Buffer.from(d).toString('base64');
}
