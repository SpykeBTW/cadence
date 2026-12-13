/**
 * RFC 9562 monotonic UUIDv7 generator using WebCrypto.
 * Chronologically sortable across offline clients without server ID remapping.
 */

let lastTimestamp = 0;
let seq = 0;

export function uuidv7(nowMs: number = Date.now()): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);

  let ts = Math.max(0, Math.floor(nowMs));
  if (ts <= lastTimestamp) {
    seq = (seq + 1) & 0x0fff;
    if (seq === 0) {
      ts = lastTimestamp + 1;
    } else {
      ts = lastTimestamp;
    }
  } else {
    seq = ((bytes[6] & 0x0f) << 8) | bytes[7];
  }
  lastTimestamp = ts;

  // 48-bit big-endian Unix epoch ms
  bytes[0] = Math.floor(ts / 0x10000000000) & 0xff;
  bytes[1] = Math.floor(ts / 0x100000000) & 0xff;
  bytes[2] = (ts >>> 24) & 0xff;
  bytes[3] = (ts >>> 16) & 0xff;
  bytes[4] = (ts >>> 8) & 0xff;
  bytes[5] = ts & 0xff;

  // Version 7 (0111) + 12-bit monotonic sequence in rand_a
  bytes[6] = 0x70 | ((seq >>> 8) & 0x0f);
  bytes[7] = seq & 0xff;

  // Variant RFC 4122/9562 (10xxxxxx)
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
