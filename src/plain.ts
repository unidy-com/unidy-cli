// What Unidy answered, made safe to print: a name or an address with control characters could
// move the cursor, recolour the terminal or hide what follows.
export function plain(value: unknown, max = 200): string {
  return String(value ?? '')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .trim()
    .slice(0, max);
}
