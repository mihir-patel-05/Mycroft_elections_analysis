/**
 * Repairs what files do to names: accents and curly quotes read in the wrong encoding ("ANDR\u00c3\u0089" is "ANDRÉ"), quotes
 * turned into question marks, and broken escapes (`\\LUKE" MIXON"`). The stored row keeps the source's own spelling.
 */
function repair(raw: string): string {
  let text = raw;
  if (/[\u00c3\u00e2][\u0080-\u00bf]/.test(text)) {
    const decoded = Buffer.from(text, 'latin1').toString('utf8');
    if (!decoded.includes('\ufffd')) text = decoded;
  }
  if (text.includes('\\')) text = text.replace(/[\\"]/g, '');
  return text
    .replace(/\?\?([^?]+)\?\?/g, '"$1"')
    .split(/\s+/).filter((word) => word && !word.includes('\ufffd')).join(' ');
}

/** MIT writes names in capitals: "JOSEPH R BIDEN JR" reads as "Joseph R Biden Jr". Mixed-case names keep their case. */
export function properCase(raw: string): string {
  const text = repair(raw);
  // Some files lowercase only the accented letters ("ANDRé"), so only plain letters count as mixed case.
  if (/[a-z]/.test(text)) return text;
  return text.toLowerCase()
    .replace(/(^|[\s'"(/.\-\u2018\u2019\u201c])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase())
    .replace(/\b(Ii|Iii|Iv)\b/g, (numeral) => numeral.toUpperCase())
    .replace(/\bMc(\p{L})/gu, (_, letter: string) => `Mc${letter.toUpperCase()}`);
}

const GROUPS: Record<string, string> = { 'ALL OTHER CANDIDATES': 'All other candidates', OTHER: 'Other candidates', WRITEIN: 'Write-ins', 'WRITE-IN': 'Write-ins', 'WRITE-INS': 'Write-ins', SCATTERING: 'Write-ins' };
export const candidateName = (raw: string) => GROUPS[raw] ?? properCase(raw);

export const PARTY_WORDS = { D: 'Democratic', R: 'Republican' } as const;

/** The party in words. `detail` is the source's own label, with every line of a fusion ticket. */
export function partyLabel(party: 'D' | 'R' | 'O', detail: string, writeIn: boolean): string {
  if (party !== 'O') {
    const others = detail.split(', ').filter((line) => line && !/^(DEMOCRAT|REPUBLICAN|INDEPENDENT-REPUBLICAN)/.test(line)).map(properCase);
    return [PARTY_WORDS[party], ...others].join(', ');
  }
  if (writeIn) return 'Write-in';
  return detail && detail !== 'OTHER' && detail !== 'NONE' ? properCase(detail) : 'Other or not recorded';
}
