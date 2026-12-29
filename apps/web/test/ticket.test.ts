import { describe, expect, it } from 'vitest';
import {
  candidateLines,
  decodeTicket,
  encodeTicket,
  sdpFromTicket,
  type Ticket,
  ticketFromSdp,
} from '../src/net/ticket.ts';

const FINGERPRINT = Array.from({ length: 32 }, (_, i) => (i * 7).toString(16).padStart(2, '0'))
  .join(':')
  .toUpperCase();
/** What a browser says about itself, shortened. */
const SDP = [
  'v=0',
  'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
  'a=candidate:1 1 udp 2113937151 4f1c2d3e-0a1b-4c2d-8e3f-112233445566.local 50123 typ host generation 0',
  'a=candidate:2 1 udp 2113937150 2001:db8::ff00:42:8329 443 typ host',
  'a=candidate:3 1 tcp 1518280447 192.168.1.4 9 typ host tcptype active',
  'a=candidate:4 1 udp 1677729535 203.0.113.7 61000 typ srflx raddr 0.0.0.0 rport 0',
  'a=ice-ufrag:aB3+',
  'a=ice-pwd:abcdefghijklmnopqrstuv/+',
  `a=fingerprint:sha-256 ${FINGERPRINT}`,
  'a=setup:actpass',
  '',
].join('\r\n');

describe('tickets', () => {
  const ticket = ticketFromSdp('offer', SDP);

  it('keep what matters of what a browser says', () => {
    expect(ticket).toMatchObject({ name: 'aB3+', password: 'abcdefghijklmnopqrstuv/+' });
    expect(ticket.routes).toEqual([
      { address: '203.0.113.7', port: 61000, isPublic: true },
      { address: '4f1c2d3e-0a1b-4c2d-8e3f-112233445566.local', port: 50123, isPublic: false },
      { address: '2001:db8::ff00:42:8329', port: 443, isPublic: false },
    ]);
    expect(sdpFromTicket(ticket)).toContain(`a=fingerprint:sha-256 ${FINGERPRINT}\r\n`);
  });

  it('fit in a chat message and come out the same', () => {
    const code = encodeTicket(ticket);
    expect(code.length).toBeLessThan(170);
    const back = decodeTicket(`here you go:\n https://example.org/#/meet/abc/${code}\n`);
    const long = '2001:0db8:0000:0000:0000:ff00:0042:8329';
    const routes = ticket.routes.map((route) =>
      route.address.startsWith('2001') ? { ...route, address: long } : route,
    );
    expect(back).toEqual({ ...ticket, routes });
    expect(candidateLines(back)[0]).toMatch(/ 203\.0\.113\.7 61000 typ srflx /);
  });

  it('notice when part of them is missing', () => {
    const code = encodeTicket(ticket);
    for (const bad of ['', 'hello', code.slice(0, -4), code.slice(3), code.replace('a', 'b')]) {
      expect(() => decodeTicket(bad)).toThrow('not a whole code');
    }
  });

  it('cannot smuggle in lines of their own', () => {
    const evil: Ticket = { ...ticket, name: 'abcd\r\na=setup:passive' };
    expect(() => decodeTicket(encodeTicket(evil))).toThrow();
  });
});
