/** Pure frame planning used by the experimental Mega Bezel offline exporter.
 * Time values are WebCodecs microseconds; source seeks sample frame midpoints.
 */
export const OFFLINE_FPS = 30;
export function makeFramePlan(sourceDurationSec, requestedSec = 3, fps = OFFLINE_FPS) {
  if (!Number.isFinite(sourceDurationSec) || sourceDurationSec <= 0)
    throw new Error('Source video must have a finite positive duration');
  if (!Number.isFinite(requestedSec) || requestedSec < 0)
    throw new Error('Clip length must be a non-negative number');
  if (fps !== 30) throw new Error('This exporter currently supports only 30 FPS');
  const seconds = requestedSec === 0 ? sourceDurationSec : Math.min(requestedSec, sourceDurationSec);
  const count = Math.floor(seconds * fps + 1e-7);
  if (count < 1) throw new Error('Selected clip is shorter than one complete 30 FPS frame');
  return {
    count, seconds, fps,
    sampleSec(i) {
      if (!Number.isInteger(i) || i < 0 || i >= count) throw new RangeError('Frame index out of range');
      return Math.min((i + 0.5) / fps, sourceDurationSec - 0.000001);
    },
    timestampUs(i) {
      if (!Number.isInteger(i) || i < 0 || i > count) throw new RangeError('Frame boundary out of range');
      return Math.round(i * 1_000_000 / fps);
    },
    durationUs(i) {
      if (!Number.isInteger(i) || i < 0 || i >= count) throw new RangeError('Frame index out of range');
      return this.timestampUs(i + 1) - this.timestampUs(i);
    },
  };
}
export function containRect(w, h, size) {
  if (!(w > 0 && h > 0 && size > 0) || ![w,h,size].every(Number.isFinite))
    throw new Error('Invalid source/output dimensions');
  const scale = Math.min(size / w, size / h);
  const drawW = w * scale, drawH = h * scale;
  return { x: (size - drawW) / 2, y: (size - drawH) / 2, width: drawW, height: drawH };
}
export function getExportBitrate(size) {
  if (![512,1024,2048].includes(size)) throw new Error('Unsupported export resolution');
  return {512:12_000_000,1024:25_000_000,2048:50_000_000}[size];
}
