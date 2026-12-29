import type { ByteConnection, Room } from '@driftless/sync';
import {
  candidateLines,
  decodeTicket,
  encodeTicket,
  sdpFromTicket,
  type Ticket,
  ticketFromSdp,
} from './ticket.ts';

export type DirectState = 'waiting' | 'open' | 'closed';

/** Asked for this browser's address as seen from outside, and for nothing else. */
const STUN = 'stun:stun.l.google.com:19302';
/** Every browser accepts messages up to this size. */
const PART = 60 * 1024;
/** Stop handing messages to the browser above this, since it gives up on a connection at 16 MB. */
const MAX_BUFFERED = 1024 * 1024;
/** A STUN server that cannot be reached would otherwise hold everything up. */
const GATHERING = 2500;
/**
 * Browsers often never say that they have finished looking. Once the address seen from outside is
 * known, the last one that matters, wait only this long for others.
 */
const QUIET = 250;
const RETRY = 4000;

export const canConnectDirectly = 'RTCPeerConnection' in globalThis;

/**
 * A connection from this browser straight to another one.
 *
 * Browsers cannot find each other by themselves: two short messages have to pass between them first,
 * and normally a server carries those. Here the people do, by sending each other a link and a reply.
 * After that nothing is in between, and WebRTC encrypts what is said.
 */
export class DirectLink {
  readonly #peer = new RTCPeerConnection({ iceServers: [{ urls: STUN }] });
  readonly #channel: RTCDataChannel;
  readonly #room: Room;
  readonly #onChange: () => void;
  readonly #waiting: Uint8Array<ArrayBuffer>[] = [];
  readonly #found: string[] = [];
  #connection: ByteConnection | null = null;
  #retry: ReturnType<typeof setInterval> | null = null;
  #state: DirectState = 'waiting';

  private constructor(room: Room, onChange: () => void) {
    this.#room = room;
    this.#onChange = onChange;
    // Both sides open the same channel, so neither has to wait for the other to announce it.
    this.#channel = this.#peer.createDataChannel('board', { negotiated: true, id: 0 });
    this.#channel.binaryType = 'arraybuffer';
    this.#channel.bufferedAmountLowThreshold = MAX_BUFFERED / 4;
    this.#channel.onopen = () => {
      this.#stopRetrying();
      this.#connection = room.connect((bytes) => this.#send(bytes), PART);
      this.#set('open');
    };
    this.#channel.onmessage = ({ data }) => {
      try {
        this.#connection?.receive(new Uint8Array(data as ArrayBuffer));
      } catch (error) {
        console.warn('Ignored a message that could not be read', error);
      }
    };
    this.#peer.addEventListener('icecandidate', ({ candidate }) => {
      if (candidate?.candidate) this.#found.push(`a=${candidate.candidate}`);
    });
    this.#channel.onbufferedamountlow = () => this.#drain();
    this.#channel.onclose = () => this.close();
    this.#peer.onconnectionstatechange = () => {
      // Before the channel has opened, "failed" only means that nobody has answered yet.
      const { connectionState } = this.#peer;
      if (this.#state === 'open' && connectionState === 'failed') this.close();
    };
  }

  /** Starts a connection. The code goes to the other person, whose reply goes to `accept`. */
  static async invite(
    room: Room,
    onChange: () => void,
  ): Promise<{ link: DirectLink; code: string }> {
    const link = new DirectLink(room, onChange);
    return link.#orClose(async () => {
      await link.#peer.setLocalDescription(await link.#peer.createOffer());
      return { link, code: await link.#describe('offer') };
    });
  }

  /** Takes up an invitation. The code goes back to whoever sent it. */
  static async reply(
    room: Room,
    invitation: string,
    onChange: () => void,
  ): Promise<{ link: DirectLink; code: string }> {
    const ticket = decodeTicket(invitation);
    if (ticket.type !== 'offer') throw new Error('That is a reply, not an invitation.');
    const link = new DirectLink(room, onChange);
    return link.#orClose(async () => {
      await link.#peer.setRemoteDescription({ type: 'offer', sdp: sdpFromTicket(ticket) });
      await link.#peer.setLocalDescription(await link.#peer.createAnswer());
      const code = await link.#describe('answer');
      link.#seek(ticket);
      return { link, code };
    });
  }

  async accept(reply: string): Promise<void> {
    const ticket = decodeTicket(reply);
    if (ticket.type !== 'answer') {
      throw new Error('That is your own invitation. Paste what they sent back.');
    }
    if (this.#peer.signalingState !== 'have-local-offer') {
      throw new Error(
        'This invitation has been answered already. Make a new one for somebody else.',
      );
    }
    await this.#peer.setRemoteDescription({ type: 'answer', sdp: sdpFromTicket(ticket) });
    this.#seek(ticket);
  }

  get state(): DirectState {
    return this.#state;
  }

  get inSync(): boolean {
    return this.#connection?.inSync ?? false;
  }

  close(): void {
    if (this.#state === 'closed') return;
    this.#stopRetrying();
    if (this.#connection) this.#room.disconnect(this.#connection);
    this.#connection = null;
    this.#peer.close();
    this.#set('closed');
  }

  async #orClose<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      this.close();
      throw error;
    }
  }

  /** Waits until the browser knows its own addresses, and writes them down. */
  async #describe(type: Ticket['type']): Promise<string> {
    const peer = this.#peer;
    await new Promise<void>((resolve) => {
      if (peer.iceGatheringState === 'complete') return resolve();
      const done = new AbortController();
      const { signal } = done;
      const finish = () => {
        done.abort();
        clearTimeout(timer);
        clearTimeout(quiet);
        resolve();
      };
      const timer = setTimeout(finish, GATHERING);
      let quiet: ReturnType<typeof setTimeout> | undefined;
      const listen = () => {
        if (peer.iceGatheringState === 'complete') return finish();
        if (!this.#found.some((line) => line.includes(' typ srflx'))) return;
        clearTimeout(quiet);
        quiet = setTimeout(finish, QUIET);
      };
      peer.addEventListener('icegatheringstatechange', listen, { signal });
      peer.addEventListener('icecandidate', listen, { signal });
    });
    // Some browsers write addresses into the description only once they have looked for all of them.
    const sdp = [peer.localDescription?.sdp ?? '', ...this.#found].join('\r\n');
    const ticket = ticketFromSdp(type, sdp);
    if (ticket.routes.length === 0) {
      throw new Error('This browser found no way to be reached. Is it online?');
    }
    return encodeTicket(ticket);
  }

  /**
   * Tries the addresses of the other side, and keeps trying. Browsers give up after some seconds, but
   * a person may need minutes to send a reply. Until then it knocks on a door that nobody opens.
   */
  #seek(ticket: Ticket): void {
    const knock = () => {
      for (const candidate of candidateLines(ticket)) {
        this.#peer
          .addIceCandidate({ candidate, sdpMid: '0', sdpMLineIndex: 0 })
          // A kind of address that this browser cannot use. There may be others.
          .catch(() => {});
      }
    };
    knock();
    this.#retry = setInterval(knock, RETRY);
  }

  #stopRetrying(): void {
    if (this.#retry !== null) clearInterval(this.#retry);
    this.#retry = null;
  }

  #send(bytes: Uint8Array<ArrayBuffer>): void {
    this.#waiting.push(bytes);
    this.#drain();
  }

  #drain(): void {
    const channel = this.#channel;
    while (channel.readyState === 'open' && channel.bufferedAmount < MAX_BUFFERED) {
      const next = this.#waiting.shift();
      if (!next) return;
      channel.send(next);
    }
  }

  #set(state: DirectState): void {
    this.#state = state;
    this.#onChange();
  }
}
