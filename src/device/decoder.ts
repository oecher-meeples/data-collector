import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  GlobalHistogramBinarizer,
  HybridBinarizer,
  MultiFormatReader,
  NotFoundException,
  RGBLuminanceSource,
} from '@zxing/library';

export type ScanMode = 'qr' | 'ean';

export interface Detection {
  text: string;
  format: string;
  engine: 'native' | 'zxing';
}

interface NativeDetector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string; format: string }[]>;
}
interface NativeDetectorClass {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats(): Promise<string[]>;
}

const NATIVE_FORMATS: Record<ScanMode, string[]> = { qr: ['qr_code'], ean: ['ean_13', 'ean_8', 'upc_a'] };
const ZXING_FORMATS: Record<ScanMode, BarcodeFormat[]> = {
  qr: [BarcodeFormat.QR_CODE],
  ean: [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8],
};

/** Bildausschnitt (Anteil, zentriert), maximale Kantenlänge, Drehung und Binarisierung. */
interface Variant {
  w: number;
  h: number;
  max: number;
  rotate?: boolean;
  histogram?: boolean;
}

// Reihum je Bild eine Variante: erhöht die Trefferquote, ohne die Bildrate zu drücken.
const VARIANTS: Record<ScanMode, Variant[]> = {
  qr: [
    { w: 1, h: 0.6, max: 1000 },
    { w: 1, h: 1, max: 1280 },
    { w: 0.6, h: 0.4, max: 1000, histogram: true },
  ],
  ean: [
    { w: 1, h: 0.5, max: 1600 },
    { w: 0.7, h: 0.35, max: 1600, histogram: true },
    { w: 1, h: 1, max: 1280 },
    // Hochkant liegende Barcodes: selbst drehen.
    { w: 0.8, h: 0.8, max: 1280, rotate: true },
  ],
};

function createReader(mode: ScanMode): MultiFormatReader {
  const reader = new MultiFormatReader();
  reader.setHints(
    new Map<DecodeHintType, unknown>([
      [DecodeHintType.POSSIBLE_FORMATS, ZXING_FORMATS[mode]],
      [DecodeHintType.TRY_HARDER, true],
    ]),
  );
  return reader;
}

export class Decoder {
  private readonly readers: Record<ScanMode, MultiFormatReader> = { qr: createReader('qr'), ean: createReader('ean') };
  private readonly work = document.createElement('canvas');
  private native: Partial<Record<ScanMode, NativeDetector>> = {};
  private nativeFailures = 0;
  private tick = 0;

  constructor(private readonly onProblem: (what: string, error: unknown) => void) {
    void this.initNative();
  }

  get hasNative(): boolean {
    return Object.keys(this.native).length > 0;
  }

  private async initNative(): Promise<void> {
    const Detector = (globalThis as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
    if (!Detector) return;
    try {
      const supported = await Detector.getSupportedFormats();
      for (const mode of ['qr', 'ean'] as const) {
        const formats = NATIVE_FORMATS[mode].filter((f) => supported.includes(f));
        if (formats.includes(NATIVE_FORMATS[mode][0]!)) this.native[mode] = new Detector({ formats });
      }
    } catch (error) {
      this.onProblem('BarcodeDetector', error);
    }
  }

  async decode(frame: HTMLCanvasElement, mode: ScanMode): Promise<Detection | null> {
    return (await this.decodeNative(frame, mode)) ?? this.decodeZxing(frame, mode);
  }

  private async decodeNative(frame: HTMLCanvasElement, mode: ScanMode): Promise<Detection | null> {
    const detector = this.native[mode];
    if (!detector) return null;
    try {
      const [hit] = await Promise.race([
        detector.detect(frame),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Zeitüberschreitung')), 1000)),
      ]);
      this.nativeFailures = 0;
      if (!hit) return null;
      if (hit.format === 'upc_a') return { text: `0${hit.rawValue}`, format: 'ean_13', engine: 'native' };
      return { text: hit.rawValue, format: hit.format, engine: 'native' };
    } catch (error) {
      if (++this.nativeFailures >= 3) {
        this.native = {};
        this.onProblem('BarcodeDetector abgeschaltet', error);
      }
      return null;
    }
  }

  private decodeZxing(frame: HTMLCanvasElement, mode: ScanMode): Detection | null {
    const variants = VARIANTS[mode];
    const variant = variants[this.tick++ % variants.length]!;
    const sw = Math.round(frame.width * variant.w);
    const sh = Math.round(frame.height * variant.h);
    const scale = Math.min(1, variant.max / Math.max(sw, sh));
    const dw = Math.max(1, Math.round(sw * scale));
    const dh = Math.max(1, Math.round(sh * scale));
    const width = variant.rotate ? dh : dw;
    const height = variant.rotate ? dw : dh;
    this.work.width = width;
    this.work.height = height;
    const context = this.work.getContext('2d', { willReadFrequently: true })!;
    if (variant.rotate) {
      context.translate(width, 0);
      context.rotate(Math.PI / 2);
    }
    context.drawImage(frame, (frame.width - sw) / 2, (frame.height - sh) / 2, sw, sh, 0, 0, dw, dh);

    // Eigene Graustufen statt @zxing/browser: dessen Canvas-Quelle wirft mit TRY_HARDER beim Drehen.
    const rgba = context.getImageData(0, 0, width, height).data;
    const gray = new Uint8ClampedArray(width * height);
    for (let i = 0, j = 0; j < gray.length; i += 4, j++) {
      gray[j] = (rgba[i]! * 306 + rgba[i + 1]! * 601 + rgba[i + 2]! * 117 + 512) >> 10;
    }
    const source = new RGBLuminanceSource(gray, width, height);
    const binarizer = variant.histogram ? new GlobalHistogramBinarizer(source) : new HybridBinarizer(source);
    try {
      const result = this.readers[mode].decodeWithState(new BinaryBitmap(binarizer));
      const format = BarcodeFormat[result.getBarcodeFormat()]!.toLowerCase();
      return { text: result.getText(), format, engine: 'zxing' };
    } catch (error) {
      if (!(error instanceof NotFoundException)) console.debug('ZXing', error);
      return null;
    }
  }
}
