/** PostgreSQL `text` / JSON cannot store U+0000; PDF extractors sometimes emit NUL. */
export function stripNullBytes(s: string): string {
  return s.replace(/\0/g, "");
}

export function stripNullBytesNullable(s: string | null): string | null {
  if (s == null) return null;
  const t = stripNullBytes(s);
  return t.length === 0 ? null : t;
}
