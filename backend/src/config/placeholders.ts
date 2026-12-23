/**
 * The values `.env.example` has shown for secrets. They are public, so a copied file must not turn them into working
 * credentials. Every one starts the same way, and a new example value has to as well.
 */
export function isPlaceholder(value: string): boolean {
  return /^replace-with/i.test(value.trim());
}
