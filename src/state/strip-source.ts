/** Read an image's source strip. The editor and the site share this reader. */
import { imageKind } from '../model/embed';
import { decodeStrip } from '../model/strip';

/**
 * The source in the pixel strip of a PNG, JPEG or WebP, for a host that dropped the metadata or
 * saved the picture again; else null.
 */
export async function readStripSource(file: Blob) {
  try {
    if (!imageKind(new Uint8Array(await file.slice(0, 12).arrayBuffer()))) return null;
    const bitmap = await createImageBitmap(file);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    return (await decodeStrip(ctx.getImageData(0, 0, bitmap.width, bitmap.height))).source;
  } catch {
    return null;
  }
}
