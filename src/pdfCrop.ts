/** Crop the white page margins while preserving a small safety border around all visible PDF content. */
export function cropPdfCanvasToContent(source: HTMLCanvasElement): HTMLCanvasElement {
  const { width, height } = source;
  if (!width || !height) return source;
  const context = source.getContext('2d', { willReadFrequently: true });
  if (!context) return source;
  let pixels: Uint8ClampedArray;
  try { pixels = context.getImageData(0, 0, width, height).data; } catch { return source; }
  const rowHits = new Uint32Array(height);
  const colHits = new Uint32Array(width);
  const threshold = 250;
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      const i = rowOffset + x * 4;
      if (pixels[i + 3] > 16 && (pixels[i] < threshold || pixels[i + 1] < threshold || pixels[i + 2] < threshold)) {
        rowHits[y]++; colHits[x]++;
      }
    }
  }
  const minRowHits = Math.max(3, Math.floor(width * 0.0005));
  const minColHits = Math.max(3, Math.floor(height * 0.0005));
  let top = 0, bottom = height - 1, left = 0, right = width - 1;
  while (top < height && rowHits[top] < minRowHits) top++;
  while (bottom >= top && rowHits[bottom] < minRowHits) bottom--;
  while (left < width && colHits[left] < minColHits) left++;
  while (right >= left && colHits[right] < minColHits) right--;
  if (top >= bottom || left >= right) return source;
  const padX = Math.max(8, Math.round(width * 0.008));
  const padY = Math.max(8, Math.round(height * 0.008));
  left = Math.max(0, left - padX); right = Math.min(width - 1, right + padX);
  top = Math.max(0, top - padY); bottom = Math.min(height - 1, bottom + padY);
  const cropWidth = right - left + 1, cropHeight = bottom - top + 1;
  if (cropWidth >= width * 0.99 && cropHeight >= height * 0.99) return source;
  const cropped = document.createElement('canvas');
  cropped.width = cropWidth; cropped.height = cropHeight;
  const croppedContext = cropped.getContext('2d', { alpha: false });
  if (!croppedContext) return source;
  croppedContext.fillStyle = '#fff';
  croppedContext.fillRect(0, 0, cropWidth, cropHeight);
  croppedContext.drawImage(source, left, top, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
  return cropped;
}
