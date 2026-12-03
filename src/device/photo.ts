const MAX_EDGE = 1600;
const QUALITY = 0.8;

/** JPEG mit langer Kante ≤ 1600 px. */
export async function toJpeg(source: CanvasImageSource, width: number, height: number): Promise<ArrayBuffer> {
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
  // Speicher des Canvas sofort freigeben (iOS-Limit).
  canvas.width = canvas.height = 0;
  if (!blob || blob.size === 0) throw new Error('Foto konnte nicht erzeugt werden');
  return blob.arrayBuffer();
}

export async function fileToJpeg(file: File): Promise<ArrayBuffer> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return await toJpeg(image, image.naturalWidth, image.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Ersatzweg ohne Live-Kamera. Muss direkt aus einem Tipp heraus aufgerufen werden. */
export function pickImageFile(onFile: (file: File) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.setAttribute('capture', 'environment');
  input.style.display = 'none';
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.remove();
    if (file) onFile(file);
  });
  document.body.append(input);
  input.click();
}
