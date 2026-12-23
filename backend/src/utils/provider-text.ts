/** Text from outside services, made safe to store in an error or write on one log line. */

// Line breaks, terminal codes, and the marks that reorder text on screen.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g;

/** On one line, with no control characters, and no longer than `max`. */
export function plainText(value: unknown, max = 300): string {
  const text = String(value ?? '').replace(CONTROL, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Replaces an API key wherever a provider repeats it back, plain or as it appears in a web address. */
export function withoutKey(text: string, key: string | undefined): string {
  if (!key) return text;
  const inQuery = new URLSearchParams({ k: key }).toString().slice(2);
  const forms = [...new Set([key, encodeURIComponent(key), inQuery])].sort((a, b) => b.length - a.length);
  return forms.reduce((result, form) => result.replaceAll(form, '[redacted]'), text);
}
