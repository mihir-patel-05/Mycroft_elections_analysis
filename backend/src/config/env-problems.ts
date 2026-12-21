/**
 * What to log when settings can't be read: each setting's name, and whether it is missing or not a value we accept.
 * Never the value or the parser's own message, because a secret pasted into the wrong setting would end up in the logs.
 */
export function settingProblems(names: readonly string[], refused: ReadonlySet<string>, isSet: (name: string) => boolean): string[] {
  return names.filter((name) => refused.has(name)).map((name) => `${name}: ${isSet(name) ? 'not a value we accept' : 'missing'}`);
}
