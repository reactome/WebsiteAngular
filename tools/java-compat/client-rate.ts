/**
 * Requests a minute from one client (spec 033 T023, shared with the analysis
 * service by spec 040 T040): content-node's uploads and custom token reads,
 * and the analysis service's fetches by address, each a rate of its own.
 * The client is the address nginx saw, its X-Real-IP (clientKey); each
 * service writes its own refusal from the seconds ClientRate gives. AtOnce
 * counts what each client has under way (content-node's uploads and custom
 * reads, the analysis service's fetches by address).
 */
import { isIPv6 } from 'node:net';

/**
 * The client a request is counted against, from its X-Real-IP, which nginx
 * sets from the connection; never X-Forwarded-For, which a request can set
 * itself. An IPv6 address is counted by its /64, the block one subscriber
 * is usually given, so that a client cannot pass the rate by taking
 * another of its own addresses (an IPv4 address mapped into IPv6 as that
 * IPv4 address). A request without it (one that did not come through
 * nginx) is counted with every other such request.
 */
export function clientKey(realIp: string): string {
  const real = realIp.trim();
  const address = (real.split('%')[0] ?? '').toLowerCase();
  if (!isIPv6(address)) return real;
  const groups = ipv6Groups(address);
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff)
    return [groups[6] ?? 0, groups[7] ?? 0]
      .flatMap((group) => [group >> 8, group & 0xff])
      .join('.');
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(':')}::/64`;
}

/** An IPv6 address's eight groups (one net.isIPv6 takes): `::` filled in, an IPv4 tail as two. */
function ipv6Groups(address: string): number[] {
  const groups = (part: string) =>
    part === ''
      ? []
      : part.split(':').flatMap((group) => {
          if (!group.includes('.')) return [parseInt(group, 16)];
          const [a = 0, b = 0, c = 0, d = 0] = group.split('.').map(Number);
          return [(a << 8) | b, (c << 8) | d];
        });
  const [head = '', tail = ''] = address.split('::');
  const front = groups(head);
  const back = address.includes('::') ? groups(tail) : [];
  return [...front, ...Array<number>(8 - front.length - back.length).fill(0), ...back];
}

const MINUTE_MS = 60_000;

/** Requests counted in the last minute, by client: when each came, each client's list oldest first. */
export class ClientRate {
  // A Map keeps the order keys were set in: a client counted is moved to
  // the end, so those not counted for a minute are at the front, and are
  // forgotten there without walking the rest.
  readonly #times = new Map<string, number[]>();
  readonly #limit: () => number;
  constructor(limit: () => number) {
    this.#limit = limit;
  }

  /** The requests a minute each client may make now. */
  get limit(): number {
    return this.#limit();
  }

  /** How many clients are remembered: for the spec. */
  get clients(): number {
    return this.#times.size;
  }

  forget(): void {
    this.#times.clear();
  }

  /**
   * A request from `client` counted, and undefined; or, where the client
   * has had the limit's requests in the last minute, nothing counted and the
   * seconds until the oldest of them stops counting (at least 1), its
   * Retry-After.
   */
  refusal(client: string): number | undefined {
    const now = Date.now();
    for (const [key, times] of this.#times) {
      if (now - (times.at(-1) ?? 0) < MINUTE_MS) break;
      this.#times.delete(key);
    }
    const times = (this.#times.get(client) ?? []).filter((time) => now - time < MINUTE_MS);
    if (times.length >= this.limit) {
      // Left where it is: its last count has not changed.
      this.#times.set(client, times);
      return Math.max(1, Math.ceil(((times[0] ?? now) + MINUTE_MS - now) / 1000));
    }
    times.push(now);
    this.#times.delete(client);
    this.#times.set(client, times);
    return undefined;
  }
}

/** How many of something each client has under way at once. */
export class AtOnce {
  readonly #clients = new Map<string, number>();

  /** The client's under way now. */
  of(client: string): number {
    return this.#clients.get(client) ?? 0;
  }

  /** Every client's under way now. */
  get total(): number {
    let total = 0;
    for (const now of this.#clients.values()) total += now;
    return total;
  }

  /** One more of the client's counted, and what gives it up (once). */
  enter(client: string): () => void {
    this.#clients.set(client, this.of(client) + 1);
    let left = false;
    return () => {
      if (left) return;
      left = true;
      const now = this.of(client) - 1;
      if (now > 0) this.#clients.set(client, now);
      else this.#clients.delete(client);
    };
  }
}
