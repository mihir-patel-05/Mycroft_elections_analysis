/**
 * What an error may say in a log, a database row or an alert. The whole error object never goes there: Prisma's quote the
 * query's arguments (a visitor's search, a donor's row), and an HTTP client's hold the request with its key.
 */
import { maskSecrets } from '../services/monitoring/scrub.js';

const MAX_LENGTH = 2000;

/** Prisma's message without the code and arguments it quotes: which call failed, then why. */
function prismaMessage(name: string, message: string): string {
  const call = message.match(/Invalid `([^`]{1,200})` invocation/)?.[1].match(/[\w$.]+\(\)$/)?.[0];
  // The reason is the last paragraph of a validation error. Other errors give it after the call, whose source line starts with an arrow.
  const reason = name === 'PrismaClientValidationError'
    ? message.trim().split(/\n\s*\n/).at(-1)!
    : message.replace(/^[^]*?\n→[^\n]*\n/, '').replace(/^\s*Invalid `[^`]{1,200}` invocation[^\n]*\n/, '');
  const clean = reason
    .replace(/argument value [^]* to ArgumentValue/, 'an argument value')
    // PostgreSQL can quote the value, the key or the whole row.
    .replace(/(invalid input [^:"\n]{1,80}: )"[^"\n]*"/g, '$1removed').replace(/Failing row contains \([^\n]*/g, 'Failing row contains removed values')
    .replace(/detail: Some\("(?:[^"\\]|\\.)*"\)/g, 'detail: removed').replace(/\bDETAIL:[^\n]*/g, 'DETAIL: removed')
    .replace(/`[\w.-]+:\d+`/g, 'its address')
    .replace(/\s+/g, ' ').trim();
  return `${call ? `${call}: ` : ''}${clean}`.slice(0, 500);
}

/** An error's message with secrets, and anything a query was given, removed. */
export function safeErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const name = error instanceof Error ? error.name : '';
  return maskSecrets(name.startsWith('PrismaClient') ? prismaMessage(name, message) : message).slice(0, MAX_LENGTH);
}

/** Where it was thrown: function names, files and lines, without the message that a stack starts with. */
function frames(error: Error): string {
  const { stack = '', message } = error;
  const at = stack.indexOf(message);
  return stack.slice(at === -1 ? 0 : at + message.length).split('\n').filter((line) => /^\s{2,8}at /.test(line)).slice(0, 5).join('\n');
}

const codeOf = (error: Error): string => {
  const { code } = error as { code?: unknown };
  return typeof code === 'string' || typeof code === 'number' ? String(code) : '';
};

/** What `error.cause` says, one level deep: a failed fetch is only "fetch failed", and why is in its cause. */
function causeText({ cause }: Error): string {
  if (!(cause instanceof Error)) return '';
  // When every address of a host failed, the cause has a code and no message.
  const why = [codeOf(cause), safeErrorText(cause)].filter(Boolean).join(': ');
  return why && ` (cause: ${why})`;
}

/** One line in the log for an error: its name, code, cleaned message and cause, then where it came from. */
export function logError(context: string, error: unknown): void {
  if (!(error instanceof Error)) {
    console.error(`${context} ${safeErrorText(error)}`);
    return;
  }
  const label = [error.name, codeOf(error)].filter(Boolean).join(' ');
  const where = frames(error);
  console.error(`${context} ${label}: ${safeErrorText(error)}${causeText(error)}${where ? `\n${where}` : ''}`);
}

/** Node exits on a rejected promise that nobody handles, unless something listens. This logs it like any other error. */
export function logUnhandledRejections(): void {
  process.on('unhandledRejection', (reason) => logError('❌ Unhandled promise rejection:', reason));
}
