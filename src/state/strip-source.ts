/** Read a PNG's source strip. The editor and the site share this reader. */
import { decodeStrip } from '../model/strip';

/** The source in a PNG's pixel strip, for a host that dropped the metadata chunk; else null. */
export async function readStripSource(file: Blob) {
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    return (await decodeStrip(ctx.getImageData(0, 0, bitmap.width, bitmap.height))).source;
  } catch {
    return null;
  }
}
