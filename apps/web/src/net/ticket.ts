import { ByteReader, ByteWriter } from '@driftless/crdt';

/**
 * What two browsers have to tell each other before they can connect directly, made small enough to send
 * in a chat message.
 *
 * WebRTC describes a connection in about 500 characters of SDP, most of which is the same every time.
 * A ticket holds the rest in about 120: a name and password for finding each other, the fingerprint of
 * the certificate that the encryption is checked against, and the addresses to try.
 */
export interface Ticket {
  readonly type: 'offer' | 'answer';
  readonly name: string;
  readonly password: string;
  /** SHA-256 of the certificate. Whoever has this can tell the real other side from an impostor. */
  readonly fingerprint: Uint8Array;
  readonly routes: readonly Route[];
}

export interface Route {
  /** An IPv4 or IPv6 address, or a name ending in .local that hides the real one. */
  readonly address: string;
  readonly port: number;
  /** Seen from outside by a STUN server, as opposed to on the machine itself. */
  readonly isPublic: boolean;
}

const VERSION = 1;
const MAX_ROUTES = 8;
const KIND = { ipv4: 0, ipv6: 1, local: 2 } as const;

export function encodeTicket({ type, name, password, fingerprint, routes }: Ticket): string {
  const out = new ByteWriter();
  out.byte(VERSION * 2 + (type === 'offer' ? 0 : 1));
  out.string(name);
  out.string(password);
  out.raw(fingerprint);
  const sent = routes.slice(0, MAX_ROUTES);
  out.byte(sent.length);
  for (const { address, port, isPublic } of sent) {
    const { kind, bytes } = packAddress(address);
    out.byte(kind * 2 + (isPublic ? 1 : 0));
    out.raw(bytes);
    out.byte(port >> 8);
    out.byte(port & 0xff);
  }
  const body = out.finish();
  const whole = new Uint8Array(body.length + 2);
  whole.set(body);
  whole.set(checksum(body), body.length);
  return btoa(String.fromCharCode(...whole))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

/** Finds a ticket in whatever somebody pasted. Throws a sentence that can be shown to them. */
export function decodeTicket(pasted: string): Ticket {
  const damaged = new Error('That is not a whole code. Copy all of it and try again.');
  const code = pasted.match(/[\w-]{60,}/g)?.at(-1);
  if (!code) throw damaged;
  try {
    const whole = Uint8Array.from(
      atob(code.replaceAll('-', '+').replaceAll('_', '/')),
      (char) => char.codePointAt(0) as number,
    );
    const body = whole.slice(0, -2);
    if (checksum(body).some((byte, i) => byte !== whole[body.length + i])) throw damaged;
    const input = new ByteReader(body);
    const take = (length: number) => Uint8Array.from({ length }, () => input.byte());
    const head = input.byte();
    if (head >> 1 !== VERSION) throw damaged;
    const [name, password] = [input.string(), input.string()];
    // These go into the lines of an SDP, so nothing may pass that could start another line.
    if (!/^[\w+/-]{4,256}$/.test(name) || !/^[\w+/-]{22,256}$/.test(password)) throw damaged;
    const fingerprint = take(32);
    const routes = Array.from({ length: Math.min(input.byte(), MAX_ROUTES) }, (): Route => {
      const kind = input.byte();
      const address = unpackAddress(kind >> 1, take(kind >> 1 === KIND.ipv4 ? 4 : 16));
      return { address, port: input.byte() * 256 + input.byte(), isPublic: (kind & 1) === 1 };
    });
    return { type: head & 1 ? 'answer' : 'offer', name, password, fingerprint, routes };
  } catch {
    throw damaged;
  }
}

/** Reads what matters out of the description that a browser gives of itself. */
export function ticketFromSdp(type: Ticket['type'], sdp: string): Ticket {
  const value = (name: string) => {
    const found = new RegExp(`^a=${name}:(.*?)\\r?$`, 'm').exec(sdp)?.[1];
    if (!found) throw new Error(`The browser gave no ${name}`);
    return found;
  };
  const fingerprint = value('fingerprint');
  if (!/^sha-256 /i.test(fingerprint))
    throw new Error('The browser uses an unexpected fingerprint');
  const routes: Route[] = [];
  for (const [, line = ''] of sdp.matchAll(/^a=candidate:(.*?)\r?$/gm)) {
    const [, component, protocol, , address = '', port, , kind] = line.split(' ');
    if (component !== '1' || protocol?.toLowerCase() !== 'udp') continue;
    const isKnown = routes.some(
      (route) => route.address === address && route.port === Number(port),
    );
    if (!isKnown && (kind === 'host' || kind === 'srflx')) {
      routes.push({ address, port: Number(port), isPublic: kind === 'srflx' });
    }
  }
  // If there are too many, the ones seen from outside are the ones to keep.
  routes.sort((a, b) => Number(b.isPublic) - Number(a.isPublic));
  return {
    type,
    name: value('ice-ufrag'),
    password: value('ice-pwd'),
    fingerprint: Uint8Array.from(fingerprint.slice(8).trim().split(':'), (hex) =>
      Number.parseInt(hex, 16),
    ),
    routes: routes.slice(0, MAX_ROUTES),
  };
}

/** Writes the description that the other browser would have sent, without its addresses. */
export function sdpFromTicket({ type, name, password, fingerprint }: Ticket): string {
  const hex = [...fingerprint].map((byte) => byte.toString(16).padStart(2, '0').toUpperCase());
  const lines = [
    'v=0',
    'o=- 1 1 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    `a=ice-ufrag:${name}`,
    `a=ice-pwd:${password}`,
    'a=ice-options:trickle',
    `a=fingerprint:sha-256 ${hex.join(':')}`,
    `a=setup:${type === 'offer' ? 'actpass' : 'active'}`,
    'a=mid:0',
    'a=sctp-port:5000',
    'a=max-message-size:262144',
  ];
  return `${lines.join('\r\n')}\r\n`;
}

/** Each address as a line for `addIceCandidate`. */
export function candidateLines({ routes }: Ticket): string[] {
  return routes.map(({ address, port, isPublic }, i) => {
    const preference = isPublic ? 100 : 126;
    const priority = preference * 2 ** 24 + (65535 - i) * 256 + 255;
    const kind = isPublic ? 'srflx raddr 0.0.0.0 rport 0' : 'host';
    return `candidate:${i + 1} 1 udp ${priority} ${address} ${port} typ ${kind}`;
  });
}

function packAddress(address: string): { kind: number; bytes: Uint8Array } {
  const local = /^([0-9a-f-]{36})\.local$/i.exec(address)?.[1];
  if (local) return { kind: KIND.local, bytes: fromHex(local.replaceAll('-', '')) };
  if (!address.includes(':')) {
    return { kind: KIND.ipv4, bytes: Uint8Array.from(address.split('.'), Number) };
  }
  const [before = '', after] = address.split('::');
  const groups = (half: string) => half.split(':').filter(Boolean);
  const [start, end] = [groups(before), groups(after ?? '')];
  const middle = Array.from({ length: 8 - start.length - end.length }, () => '0');
  const hex = [...start, ...middle, ...end].map((group) => group.padStart(4, '0')).join('');
  return { kind: KIND.ipv6, bytes: fromHex(hex) };
}

function unpackAddress(kind: number, bytes: Uint8Array): string {
  if (kind === KIND.ipv4) return bytes.join('.');
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  if (kind === KIND.ipv6) return hex.replace(/(.{4})(?=.)/g, '$1:');
  if (kind !== KIND.local) throw new Error('Unknown kind of address');
  return `${hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')}.local`;
}

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

/** Catches a code that lost a few letters on its way. It protects from accidents, not from people. */
function checksum(bytes: Uint8Array): [number, number] {
  let sum = 0xffff;
  for (const byte of bytes) sum = (sum * 31 + byte) & 0xffff;
  return [sum >> 8, sum & 0xff];
}

/** Whether this is a whole invitation. Links get cut short when somebody copies part of one. */
export function isInvitation(code: string): boolean {
  try {
    return decodeTicket(code).type === 'offer';
  } catch {
    return false;
  }
}
