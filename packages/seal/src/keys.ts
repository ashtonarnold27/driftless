import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';

/** What sharing a board needs to know, all of it worked out from the one secret in the link. */
export interface BoardKeys {
  /** The name under which a relay keeps the board. It says nothing about the key. */
  readonly address: string;
  readonly key: Uint8Array;
}

/**
 * Splits the id of a board into a name that a relay may see and a key that it may not. Whoever has
 * the link has both. Neither can be turned back into the id, or into the other.
 */
export function deriveKeys(board: string): BoardKeys {
  const derive = (purpose: string, length: number) =>
    hkdf(sha256, encoder.encode(board), undefined, encoder.encode(purpose), length);
  return {
    address: base64url(derive('driftless relay address 1', 16)),
    key: derive('driftless board key 1', 32),
  };
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

const encoder = new TextEncoder();
