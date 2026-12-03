import type { Store } from '../data/db';
import { isStandalone, storageInfo } from './system';

export type ScanStep = 'qr' | 'ean';
export type Outcome = 'detected' | 'fallback' | 'back' | 'interrupted';

export class Diagnostics {
  private attempt: { step: ScanStep; start: number; frames: number } | null = null;

  constructor(
    private readonly store: Store,
    private readonly resolution: () => string | null,
    private readonly onWriteError: (error: unknown) => void,
  ) {}

  log(type: string, data: object = {}): void {
    this.store.addLog({ t: new Date().toISOString(), type, ...data }).catch(this.onWriteError);
  }

  problem(what: string, error: unknown): void {
    const e = error as Error | undefined;
    console.warn(what, error);
    this.log('error', { what, name: e?.name, message: e?.message ?? String(error), resolution: this.resolution() });
  }

  /** Läuft für den Schritt schon ein Versuch, bleibt dessen Startzeit erhalten. */
  begin(step: ScanStep): void {
    if (this.attempt?.step === step) return;
    this.end('interrupted');
    this.attempt = { step, start: performance.now(), frames: 0 };
  }

  frame(): void {
    if (this.attempt) this.attempt.frames++;
  }

  end(outcome: Outcome, details: { format?: string; engine?: string; fallback?: string } = {}): void {
    if (!this.attempt) return;
    const { step, start, frames } = this.attempt;
    this.attempt = null;
    this.log('attempt', {
      step,
      outcome,
      durationMs: Math.round(performance.now() - start),
      frames,
      format: null,
      fallback: null,
      resolution: this.resolution(),
      ...details,
    });
  }

  async report(exportedAt: string, extra: object): Promise<object> {
    return {
      schemaVersion: 1,
      exportedAt,
      appVersion: __APP_VERSION__,
      device: {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        language: navigator.language,
        screen: `${screen.width}x${screen.height}@${devicePixelRatio}`,
        cores: navigator.hardwareConcurrency ?? null,
        memoryGb: (navigator as { deviceMemory?: number }).deviceMemory ?? null,
        standalone: isStandalone(),
      },
      storage: await storageInfo(),
      ...extra,
      events: await this.store.getLog(),
    };
  }
}
