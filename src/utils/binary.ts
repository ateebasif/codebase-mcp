/** Heuristic: NUL bytes usually mean binary / non-text. */
export function isLikelyBinaryBuffer(buf: Buffer, sampleBytes = 16_384): boolean {
  const n = Math.min(buf.length, sampleBytes);
  for (let i = 0; i < n; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}
