import type { ReactNode } from 'react';

/** What the certification forms share: sizes (40px targets), colors, and number handling. */
export const input = 'bg-slate-900 border border-slate-500 rounded px-2 py-1 min-h-10 text-base sm:text-sm text-white [color-scheme:dark] focus:outline-none focus:ring-2 focus:ring-amber-400';
export const button = 'px-3 py-2 min-h-10 rounded text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-slate-800 focus:ring-amber-400';
export const primary = 'bg-amber-500 text-slate-900';
export const secondary = 'bg-slate-700 text-slate-100 border border-slate-500';

export function Field({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  return <label className={`block text-sm text-slate-300 ${className}`}><span className="block mb-1">{label}</span>{children}</label>;
}

const format = new Intl.NumberFormat('en-US');
export const votes = (value: number | null) => (value === null ? 'not stored' : format.format(value));
export const change = (value: number | null) => (value === null ? 'new' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${format.format(Math.abs(value))}`);

/** A typed count. Empty or unreadable is an error naming the field, never 0. */
export function readVotes(value: string | undefined, what: string): number {
  const text = (value ?? '').trim();
  if (!/^\d[\d,]*$/.test(text)) throw new Error(text ? `${what}: “${text}” is not a whole number` : `${what}: enter the votes`);
  return Number(text.replace(/,/g, ''));
}
