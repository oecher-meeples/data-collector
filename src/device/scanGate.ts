const REPEAT_MS = 1500;
const CONFIRM_MS = 1000;

/** Filtert Wiederholungen: ein Code löst erst wieder aus, wenn er ~1,5 s nicht zu sehen war. */
export class ScanGate {
  private readonly seen = new Map<string, number>();
  private pending: { text: string; at: number } | null = null;

  accept(text: string, now = Date.now()): boolean {
    const last = this.seen.get(text);
    this.seen.set(text, now);
    return last === undefined || now - last >= REPEAT_MS;
  }

  /** Nach Dialogen oder „Zurück“: den zuletzt gesehenen Code weiter ignorieren. */
  hold(text: string, now = Date.now()): void {
    this.seen.set(text, now);
  }

  /** EAN-8 liefert gelegentlich Fehllesungen, deshalb zwei gleiche Ergebnisse verlangen. */
  confirmed(text: string, now = Date.now()): boolean {
    if (text.length !== 8) return true;
    const match = this.pending?.text === text && now - this.pending.at < CONFIRM_MS;
    this.pending = { text, at: now };
    return match;
  }
}
