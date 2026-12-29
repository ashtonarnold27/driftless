import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';

const NONCE = 24;
const TAG = 16;

/**
 * Encrypts something so that nobody without the key can read or change it. `label` stays readable,
 * but the box only opens next to the same label.
 *
 * The nonce is random. With 24 bytes of it, two boxes never share one in practice, so the many copies
 * of a board need not agree on who uses which. See docs/adr/0010.
 */
export function seal(key: Uint8Array, label: Uint8Array, content: Uint8Array): Uint8Array {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE));
  const box = new Uint8Array(NONCE + content.length + TAG);
  box.set(nonce);
  box.set(xchacha20poly1305(key, nonce, label).encrypt(content), NONCE);
  return box;
}

/** Null if the box was made with another key, for another label, or has been changed. */
export function open(key: Uint8Array, label: Uint8Array, box: Uint8Array): Uint8Array | null {
  if (box.length < NONCE + TAG) return null;
  try {
    return xchacha20poly1305(key, box.subarray(0, NONCE), label).decrypt(box.subarray(NONCE));
  } catch {
    return null;
  }
}
