import { isIPv6 } from 'node:net';
import type { Request } from 'express';

/** The eight 16-bit groups of an IPv6 address, whichever way it is written. */
function groupsOf(address: string): number[] {
  // A dotted IPv4 tail (::ffff:192.0.2.1) stands for the last two groups.
  const hex = address.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_all, a, b, c, d) => `${((+a << 8) | +b).toString(16)}:${((+c << 8) | +d).toString(16)}`);
  const [head, tail] = hex.split('::').map((part) => (part ? part.split(':').map((group) => parseInt(group, 16)) : []));
  return tail ? [...head, ...Array<number>(8 - head.length - tail.length).fill(0), ...tail] : head;
}

/**
 * Who a per-visitor limit counts. One home or phone connection owns a whole IPv6 /64, so every address in it is the same
 * visitor; an IPv4 address counts as itself, also when it is written as IPv6. express-rate-limit 7 has no such helper.
 */
export function clientKey(ip: string | undefined): string {
  const address = ip?.split('%')[0] ?? '';
  if (!isIPv6(address)) return address || 'unknown';
  const groups = groupsOf(address);
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return [groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255].join('.');
  }
  return `${groups.slice(0, 4).map((group) => group.toString(16)).join(':')}::/64`;
}

/** For express-rate-limit's `keyGenerator`. */
export const rateLimitKey = (req: Request): string => clientKey(req.ip);
