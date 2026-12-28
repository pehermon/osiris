/** The two things OI asks of sharp, done with the page's own canvas: a smaller JPEG, and an image's size. */
import { Buffer } from 'buffer';
export default function sharp(input: Uint8Array) {
  let max = 0, quality = 0.8;
  const api = {
    resize(w: number) { max = w; return api; },
    jpeg(o: { quality?: number } = {}) { quality = (o.quality ?? 80) / 100; return api; },
    async metadata() { const b = await createImageBitmap(new Blob([input as BlobPart])); return { width: b.width, height: b.height }; },
    async toBuffer() {
      const b = await createImageBitmap(new Blob([input as BlobPart]));
      const k = max ? Math.min(1, max / Math.max(b.width, b.height)) : 1;
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k));
      c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', quality));
      if (!blob) throw new Error('could not encode');
      return Buffer.from(await blob.arrayBuffer());
    },
  };
  return api;
}
