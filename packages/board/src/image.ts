import { type Point, round } from './geometry.ts';

/** How large a new picture appears, however many pixels it has. */
const LONGEST_SIDE = 480;

/**
 * What kind of picture some bytes are, judged by how they begin. A name or type sent along with them
 * could say anything. SVG is left out on purpose: it is a document that can hold scripts and links.
 */
export function imageType(data: Uint8Array): string | null {
  const starts = (signature: string, at = 0) =>
    [...signature].every((char, i) => data[at + i] === char.charCodeAt(0));
  if (starts('RIFF') && starts('WEBP', 8)) return 'image/webp';
  if (starts('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (starts('\xff\xd8\xff')) return 'image/jpeg';
  return null;
}

/** The fields of a new picture with its middle at a point. */
export function placeImage(
  center: Point,
  { width, height }: { width: number; height: number },
): { at: [number, number]; size: [number, number] } {
  const scale = Math.min(LONGEST_SIDE / Math.max(width, height), 1);
  const [w, h] = [width * scale, height * scale];
  return {
    at: [round(center.x - w / 2), round(center.y - h / 2)],
    size: [round(w), round(h)],
  };
}

export function toBase64(bytes: Uint8Array): string {
  // Handing over every byte as an argument at once would overflow the stack.
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
