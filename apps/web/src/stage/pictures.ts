import { type Editor, imageType, type Placed, type Point } from '@driftless/board';

type Picture = ImageBitmap | Promise<ImageBitmap | null> | null;

/** Decoded pictures, for as long as the bytes they came from are still in use somewhere. */
const pictures = new WeakMap<Uint8Array, Picture>();
const listeners = new Set<(data: Uint8Array) => void>();

/** Hears about each picture that has finished decoding and can now be drawn. */
export function onPicture(listener: (data: Uint8Array) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A picture to draw, or null if it is not ready. Asking for it is what gets it ready. */
export function pictureOf(data: Uint8Array<ArrayBuffer>): ImageBitmap | null {
  let picture = pictures.get(data);
  if (picture === undefined) {
    picture = decode(data);
    pictures.set(data, picture);
  }
  return picture instanceof ImageBitmap ? picture : null;
}

async function decode(data: Uint8Array<ArrayBuffer>): Promise<ImageBitmap | null> {
  const type = imageType(data);
  const picture = type
    ? await createImageBitmap(new Blob([data], { type })).catch(() => null)
    : null;
  pictures.set(data, picture);
  if (picture) for (const listener of listeners) listener(data);
  return picture;
}

/** Waits until every picture among some shapes can be drawn. */
export async function loadPictures(shapes: readonly Placed[]): Promise<void> {
  await Promise.all(
    shapes.map((shape) => {
      if (shape.kind !== 'image') return null;
      pictureOf(shape.data);
      return pictures.get(shape.data);
    }),
  );
}

/** Sharp enough for a large screen, and still small enough to send to everyone on the board. */
const LONGEST_SIDE = 1600;
const LARGEST = 700_000;

/**
 * Shrinks a picture to something reasonable to share.
 *
 * It is always drawn afresh and never passed on as it was. That also strips what a camera writes into
 * a photo, such as where it was taken, which nobody expects a whiteboard to hand to others.
 */
async function shrink(file: Blob) {
  const source = await createImageBitmap(file);
  let scale = Math.min(LONGEST_SIDE / Math.max(source.width, source.height), 1);
  try {
    for (;;) {
      const width = Math.max(Math.round(source.width * scale), 1);
      const height = Math.max(Math.round(source.height * scale), 1);
      const canvas = document.createElement('canvas');
      Object.assign(canvas, { width, height });
      const context = canvas.getContext('2d') as CanvasRenderingContext2D;
      context.imageSmoothingQuality = 'high';
      context.drawImage(source, 0, 0, width, height);
      let blob = await encode(canvas, 'image/webp');
      if (blob?.type !== 'image/webp') {
        // Safari cannot write WebP. JPEG has no transparency, so put white behind it.
        context.globalCompositeOperation = 'destination-over';
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, width, height);
        blob = await encode(canvas, 'image/jpeg');
      }
      if (!blob) throw new Error('This picture could not be stored');
      if (blob.size <= LARGEST) {
        return { data: new Uint8Array(await blob.arrayBuffer()), width, height };
      }
      scale *= 0.75;
    }
  } finally {
    source.close();
  }
}

function encode(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, 0.82));
}

/** Puts picture files on the board, fanned out if there are several. */
export async function addPictures(
  editor: Editor,
  files: readonly File[],
  center?: Point,
): Promise<void> {
  const { x, y, w, h } = editor.visible;
  const middle = center ?? { x: x + w / 2, y: y + h / 2 };
  const shrunk = await Promise.allSettled(files.map(shrink));
  const ready = shrunk.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  if (ready.length === 0) return;
  editor.setTool('select');
  const ids: string[] = [];
  editor.undoManager.beginGroup();
  for (const [i, { data, width, height }] of ready.entries()) {
    const at = { x: middle.x + i * 40, y: middle.y + i * 40 };
    ids.push(editor.addImage(data, { width, height }, at));
  }
  editor.undoManager.endGroup();
  editor.select(ids);
}

export function pictureFiles(data: DataTransfer | null): File[] {
  return [...(data?.files ?? [])].filter(({ type }) => type.startsWith('image/'));
}
