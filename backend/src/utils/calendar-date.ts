/** Parse a calendar date without allowing a timezone conversion to change its day. */
export function parseCalendarDate(value: string | Date): Date {
  if (value instanceof Date) return value;

  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) throw new Error('Date must use YYYY-MM-DD format');

  const date = new Date(`${match[1]}-${match[2]}-${match[3]}T12:00:00.000Z`);
  // Date rolls a day that doesn't exist into the next month (February 31 becomes March 3), so compare what came out.
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== match[0]) throw new Error('Invalid calendar date');
  return date;
}

/** The federal general election: the Tuesday after the first Monday in November. */
export function generalElectionDay(year: number): string {
  const weekday = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  return `${year}-11-${String(2 + ((8 - weekday) % 7)).padStart(2, '0')}`;
}
