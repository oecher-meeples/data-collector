import { newPhoto, type NumberInput } from '../data/db';
import type { ScanStep } from '../device/diagnostics';
import type { Detection } from '../device/decoder';
import { signal } from '../device/feedback';
import { fileToJpeg, pickImageFile, toJpeg } from '../device/photo';
import { ScanGate } from '../device/scanGate';
import { isValidEan, normalizeTypedEan } from '../domain/ean';
import { parseInventoryNumber, parseQr } from '../domain/qr';
import { entryLabel, type EanSource, type Entry, type Step } from '../domain/types';
import type { App } from './app';
import { button, h, row, type Child } from './dom';
import { eanText, summary, thumbnails } from './entries';
import { confirmTwice, dialog, guarded, keypad, overlayOpen, showImage, textPrompt, toast } from './overlay';

export interface CaptureElements {
  stage: HTMLElement;
  title: HTMLElement;
  counter: HTMLElement;
  number: HTMLElement;
  hint: HTMLElement;
  controls: HTMLElement;
  cameraMessage: HTMLElement;
  panel: HTMLElement;
}

const TITLES: Record<Step, string> = { qr: '1 · QR-Code', ean: '2 · EAN', cover: '3 · Cover' };
const HINTS: Record<Step, string> = {
  qr: 'Inventar-Aufkleber anvisieren',
  ean: 'EAN-Barcode anvisieren',
  cover: 'Cover ins Bild nehmen',
};

const labelFor = (input: { inventoryNumber: number | null }): string =>
  input.inventoryNumber === null ? 'Spiel ohne Nummer' : `#${input.inventoryNumber}`;

const hasData = (e: Entry): boolean =>
  e.status === 'complete' || e.eanSource !== null || e.photos.cover !== null || e.photos.extra.length > 0;

export class CaptureView {
  private entries: Entry[] = [];
  private active: Entry | null = null;
  private loaded = false;
  private busy = false;
  private epoch = 0;
  private hintTimer = 0;
  private shownStep: Step | null = null;
  private readonly gate = new ScanGate();
  private readonly scanFrame = document.createElement('canvas');
  private readonly photoFrame = document.createElement('canvas');

  constructor(
    private readonly app: App,
    private readonly el: CaptureElements,
  ) {}

  private get step(): Step {
    return this.active?.step ?? 'qr';
  }

  async refresh(): Promise<void> {
    try {
      [this.entries, this.active] = await Promise.all([this.app.store.listEntries(), this.app.store.getActive()]);
      this.loaded = true;
    } catch (error) {
      this.app.storageProblem(error);
    }
    this.render();
  }

  syncAttempt(): void {
    if (this.loaded && this.step !== 'cover' && !document.hidden) this.app.diag.begin(this.step as ScanStep);
  }

  private render(): void {
    const step = this.step;
    const complete = this.entries.filter((e) => e.status === 'complete');
    const fresh = complete.filter((e) => e.exportedAt === null).length;
    this.el.stage.dataset.step = step;
    this.el.title.textContent = TITLES[step];
    this.el.counter.textContent = `${complete.length} erfasst · ${fresh} nicht exportiert`;
    this.el.number.textContent = this.active && step !== 'qr' ? entryLabel(this.active) : '';
    this.showHint(HINTS[step]);
    const panels = { qr: () => this.qrPanel(), ean: () => this.eanPanel(), cover: () => this.coverPanel() };
    this.el.panel.replaceChildren(...panels[step]().filter((c): c is Node => !!c));
    if (step !== this.shownStep) this.shieldPanel();
    this.shownStep = step;
    this.renderCamera();
    this.syncAttempt();
  }

  /** Nach einem Schrittwechsel kurz taub, damit ein Doppeltipp nicht die neue Taste darunter trifft. */
  private shieldPanel(): void {
    this.el.panel.classList.add('shield');
    setTimeout(() => this.el.panel.classList.remove('shield'), 350);
  }

  renderCamera(): void {
    const camera = this.app.camera;
    this.el.controls.replaceChildren(
      ...[
        camera.canTorch && button(camera.torchOn ? '🔦 an' : '🔦', () => void camera.toggleTorch()),
        camera.zoomRange && button(`🔍 ${camera.zoom}×`, () => void camera.cycleZoom()),
        camera.canSwitch && button('⟲ Kamera', () => void camera.switchCamera()),
      ].filter((c): c is HTMLButtonElement => !!c),
    );
    const message = camera.state === 'error' ? camera.error : camera.state === 'on' ? null : 'Kamera startet …';
    this.el.cameraMessage.hidden = message === null;
    this.el.cameraMessage.replaceChildren(
      h('p', {}, message ?? ''),
      button('Kamera neu starten', () => void camera.restart(), 'primary'),
    );
  }

  private showHint(text: string, bad = false): void {
    clearTimeout(this.hintTimer);
    this.el.hint.textContent = text;
    this.el.hint.classList.toggle('bad', bad);
    if (bad) this.hintTimer = window.setTimeout(() => this.showHint(HINTS[this.step]), 3500);
  }

  /** Verhindert Doppelauslösungen: während einer Aktion werden weitere Tipps und Scans ignoriert. */
  private async run(action: () => Promise<unknown>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.epoch++;
    try {
      await action();
    } catch (error) {
      this.app.diag.problem('action', error);
      signal('error');
      toast(`Fehler: ${(error as Error).message}`, 'bad');
    } finally {
      await this.refresh();
      this.epoch++;
      this.busy = false;
    }
  }

  private save(what: string, write: () => Promise<Entry>): Promise<{ value: Entry } | null> {
    return guarded(what, write);
  }

  private goTo(entryId: string, step: Step): Promise<void> {
    return this.run(() => this.save('Schritt', () => this.app.store.update(entryId, (e) => (e.step = step))));
  }

  private back(entryId: string, step: Step): void {
    this.app.diag.end('back');
    // Den noch sichtbaren Code nicht sofort wieder auslösen lassen.
    const code = step === 'qr' ? this.active?.qrRaw : this.active?.ean;
    if (code) this.gate.hold(code);
    void this.goTo(entryId, step);
  }

  private async finish(entryId: string, mutate?: (e: Entry) => void, photos?: Parameters<App['store']['finish']>[2]) {
    const saved = await this.save('Eintrag abschließen', () => this.app.store.finish(entryId, mutate, photos));
    if (!saved) return false;
    signal('success');
    toast(`✓ Gespeichert: ${entryLabel(saved.value)}`);
    return true;
  }

  // ---------- Schritt 1: Inventarnummer ----------

  private async chooseNumber(input: Omit<NumberInput, 'replaces'>): Promise<void> {
    let active = this.active;
    const number = input.inventoryNumber;

    if (active && active.inventoryNumber !== number && hasData(active)) {
      const choice = await dialog(`Offen: ${entryLabel(active)}`, `Neu gewählt: ${labelFor(input)}.`, [
        { label: `${entryLabel(active)} abschließen, ${labelFor(input)} neu erfassen`, value: 'new', className: 'primary' },
        { label: `Nummer von ${entryLabel(active)} ändern`, value: 'change' },
        { label: 'Abbrechen', value: 'cancel', className: 'ghost' },
      ]);
      if (choice === 'cancel') return;
      if (choice === 'new') {
        if (!(await this.finish(active.entryId))) return;
        active = null;
      }
    }

    const unchanged = active !== null && active.inventoryNumber === number;
    // Wird dieselbe Nummer nachgetippt, bleibt der gescannte Rohtext erhalten.
    const qrRaw = input.qrRaw ?? (unchanged ? active!.qrRaw : null);
    let replaces = unchanged ? active!.replaces : [];
    const duplicates =
      number === null || unchanged
        ? []
        : this.entries.filter(
            (e) => e.status === 'complete' && e.inventoryNumber === number && e.entryId !== active?.entryId,
          );
    if (duplicates.length > 0) {
      signal('warn');
      const choice = await dialog(`#${number} bereits erfasst`, duplicates.map(summary).join('\n'), [
        { label: 'Ersetzen', value: 'replace', className: 'danger' },
        { label: 'Zusätzlich', value: 'add', className: 'primary' },
        { label: 'Abbrechen', value: 'cancel', className: 'ghost' },
      ]);
      if (choice === 'cancel') return;
      if (choice === 'replace') replaces = duplicates.map((e) => e.entryId);
    }

    const saved = await this.save('Inventarnummer', () => this.app.store.assignNumber({ qrRaw, inventoryNumber: number, replaces }));
    if (saved) signal('success');
  }

  private async typeNumber(): Promise<void> {
    this.app.diag.end('fallback', { fallback: 'manual' });
    await this.run(async () => {
      const digits = await keypad('Inventarnummer', (d) =>
        parseInventoryNumber(d) === null ? 'Zahl größer 0 eingeben' : null,
      );
      if (digits !== null) await this.chooseNumber({ qrRaw: null, inventoryNumber: parseInventoryNumber(digits) });
    });
  }

  private withoutNumber(): void {
    this.app.diag.end('fallback', { fallback: 'no-number' });
    void this.run(() => this.chooseNumber({ qrRaw: null, inventoryNumber: null }));
  }

  correct(entry: Entry): void {
    if (this.active && this.active.status === 'draft' && this.active.entryId !== entry.entryId) {
      toast('Erst den offenen Eintrag abschließen oder verwerfen', 'bad');
      return;
    }
    this.app.diag.end('interrupted');
    void this.run(() => this.save('Korrektur öffnen', () => this.app.store.reopen(entry.entryId)));
  }

  async remove(entry: Entry): Promise<void> {
    await this.run(async () => {
      if (!(await confirmTwice(`${entryLabel(entry)} löschen?`, summary(entry)))) return;
      await guarded('Löschen', () => this.app.store.delete([entry.entryId]));
    });
  }

  private qrPanel(): Child[] {
    const active = this.active;
    const numberButtons = row(
      button('⌨ Nummer eingeben', () => void this.typeNumber(), 'big'),
      button('Ohne Nummer', () => this.withoutNumber(), 'big'),
    );
    if (active) {
      const draft = active.status === 'draft';
      return [
        h('p', { className: 'note' }, `${draft ? 'Offener Eintrag' : 'Korrektur'}: ${summary(active)}`),
        numberButtons,
        button(`Weiter mit ${entryLabel(active)} →`, () => void this.goTo(active.entryId, 'ean'), 'primary xl'),
        draft
          ? button('Eintrag verwerfen', () => void this.remove(active), 'ghost')
          : button('Korrektur beenden', () => void this.run(() => this.finish(active.entryId)), 'ghost'),
      ];
    }
    const last = this.entries.find((e) => e.status === 'complete');
    return [
      last && h('p', { className: 'note' }, `Zuletzt: ${summary(last)}`),
      last &&
        row(
          button('✎ Letzten korrigieren', () => this.correct(last)),
          button('🗑 Letzten löschen', () => void this.remove(last), 'ghost'),
        ),
      numberButtons,
    ];
  }

  // ---------- Schritt 2: EAN ----------

  private async saveEan(entryId: string, ean: string | null, source: EanSource, data: ArrayBuffer | null) {
    const photo = data ? newPhoto(entryId, data) : null;
    const saved = await this.save('EAN', () =>
      this.app.store.update(
        entryId,
        (e) => {
          e.ean = ean;
          e.eanSource = source;
          // Beim Eintippen bleibt ein vorhandenes EAN-Foto erhalten.
          if (source !== 'manual') e.photos.ean = photo?.id ?? null;
          e.step = 'cover';
        },
        photo ? [photo] : [],
      ),
    );
    if (saved) signal(source === 'scan' ? 'success' : 'photo');
  }

  private async typeEan(entryId: string): Promise<void> {
    this.app.diag.end('fallback', { fallback: 'manual' });
    await this.run(async () => {
      const digits = await keypad('EAN eintippen', (d) =>
        normalizeTypedEan(d) ? null : d.length < 8 ? 'EAN hat 8 oder 13 Ziffern' : 'Länge oder Prüfziffer falsch',
      );
      if (digits !== null) await this.saveEan(entryId, normalizeTypedEan(digits), 'manual', null);
    });
  }

  private eanPanel(): Child[] {
    const active = this.active!;
    const id = active.entryId;
    const photoOnly = () =>
      this.capture((data) => {
        this.app.diag.end('fallback', { fallback: 'photo-only' });
        return this.saveEan(id, null, 'photo-only', data);
      });
    const noEan = () => {
      this.app.diag.end('fallback', { fallback: 'none' });
      void this.run(() => this.saveEan(id, null, 'none', null));
    };
    return [
      active.eanSource !== null &&
        button(`Behalten: ${eanText(active)} →`, () => void this.goTo(id, 'cover'), 'primary'),
      row(button('← Zurück', () => this.back(id, 'qr'), 'ghost'), button('⌨ EAN eintippen', () => void this.typeEan(id))),
      row(button('📷 Nur Foto', photoOnly, 'xl'), button('Keine EAN', noEan, 'xl')),
    ];
  }

  // ---------- Schritt 3: Cover ----------

  /** Nimmt das Videobild auf; ohne Live-Kamera übernimmt die Kamera-App des Geräts. */
  private capture(handle: (data: ArrayBuffer) => Promise<unknown>): void {
    if (this.busy) return;
    const camera = this.app.camera;
    if (camera.state === 'error') {
      pickImageFile((file) => void this.run(async () => handle(await fileToJpeg(file))));
    } else if (camera.grab(this.photoFrame)) {
      void this.run(async () => handle(await toJpeg(this.photoFrame, this.photoFrame.width, this.photoFrame.height)));
    } else {
      toast('Kamera startet noch …', 'bad');
    }
  }

  private takeCover(entryId: string, done: boolean): void {
    this.capture(async (data) => {
      const photo = newPhoto(entryId, data);
      const mutate = (e: Entry) => void (e.photos.cover = photo.id);
      if (done) await this.finish(entryId, mutate, [photo]);
      else if (await this.save('Coverfoto', () => this.app.store.update(entryId, mutate, [photo]))) signal('photo');
    });
  }

  private takeExtra(entryId: string): void {
    this.capture(async (data) => {
      const photo = newPhoto(entryId, data);
      const saved = await this.save('Zusatzfoto', () =>
        this.app.store.update(entryId, (e) => void e.photos.extra.push(photo.id), [photo]),
      );
      if (saved) signal('photo');
    });
  }

  private editNote(entry: Entry): void {
    void this.run(async () => {
      let text = entry.note;
      const write = () => this.app.store.update(entry.entryId, (e) => (e.note = text));
      await textPrompt(`Notiz zu ${entryLabel(entry)}`, text, (value) => {
        text = value;
        write().catch((error) => this.app.storageProblem(error));
      });
      await this.save('Notiz', write);
    });
  }

  private removePhoto(entryId: string, photoId: string): void {
    void this.run(() =>
      this.save('Foto löschen', () =>
        this.app.store.update(entryId, (e) => {
          if (e.photos.cover === photoId) e.photos.cover = null;
          if (e.photos.ean === photoId) {
            e.photos.ean = null;
            if (e.eanSource === 'photo-only') e.eanSource = 'none';
          }
          e.photos.extra = e.photos.extra.filter((id) => id !== photoId);
        }),
      ),
    );
  }

  private coverPanel(): Child[] {
    const active = this.active!;
    const id = active.entryId;
    const hasCover = active.photos.cover !== null;
    const back = button('← Zurück', () => this.back(id, 'ean'), 'ghost');
    return [
      h('p', { className: 'note' }, active.note ? `${eanText(active)} · 📝 ${active.note}` : eanText(active)),
      thumbnails(this.app.store, active, (url, photoId) =>
        showImage(url, [{ label: 'Foto löschen', value: () => this.removePhoto(id, photoId), className: 'danger' }]),
      ),
      row(
        button('＋ Zusatzfoto', () => this.takeExtra(id)),
        button(active.note ? '📝 Notiz ✓' : '📝 Notiz', () => this.editNote(active)),
      ),
      hasCover
        ? row(back, button('Cover neu', () => this.takeCover(id, false)))
        : row(
            back,
            button('Cover + weitere', () => this.takeCover(id, false)),
            button('Überspringen', () => void this.run(() => this.finish(id)), 'ghost'),
          ),
      hasCover
        ? button('Fertig ✓', () => void this.run(() => this.finish(id)), 'primary xl')
        : button('📷 Cover → Fertig', () => this.takeCover(id, true), 'primary xl'),
    ];
  }

  // ---------- Scan-Schleife ----------

  private scanMode(): ScanStep | null {
    if (!this.loaded || this.busy || document.hidden || overlayOpen() || this.step === 'cover') return null;
    return this.step as ScanStep;
  }

  startScanning(): void {
    const next = async () => {
      let pause = 50;
      try {
        await this.scanOnce();
      } catch (error) {
        this.app.diag.problem('scan', error);
        pause = 2000;
      }
      setTimeout(next, pause);
    };
    void next();
  }

  private async scanOnce(): Promise<void> {
    const mode = this.scanMode();
    if (!mode || !this.app.camera.grab(this.scanFrame)) return;
    const epoch = this.epoch;
    this.app.diag.frame();
    const found = await this.app.decoder.decode(this.scanFrame, mode);
    // Ergebnis verwerfen, falls sich währenddessen der Schritt geändert hat.
    if (!found || epoch !== this.epoch || this.scanMode() !== mode) return;
    await (mode === 'qr' ? this.onQr(found) : this.onEan(found));
  }

  private async onQr({ text, format, engine }: Detection): Promise<void> {
    if (!this.gate.accept(text)) return;
    const result = parseQr(text);
    if (!result.ok) {
      signal('error');
      this.showHint(`${result.reason} – bitte den Inventar-Aufkleber scannen`, true);
      this.app.diag.log('rejected', { step: 'qr', format, raw: text });
      return;
    }
    this.app.diag.end('detected', { format, engine });
    await this.run(() => this.chooseNumber({ qrRaw: result.raw, inventoryNumber: result.inventoryNumber }));
    this.gate.hold(text);
  }

  private async onEan({ text, format, engine }: Detection): Promise<void> {
    if (!isValidEan(text) || !this.gate.confirmed(text) || !this.gate.accept(text)) return;
    const entryId = this.active!.entryId;
    this.app.diag.end('detected', { format, engine });
    // Genau das Bild speichern, in dem der Code erkannt wurde.
    await this.run(async () =>
      this.saveEan(entryId, text, 'scan', await toJpeg(this.scanFrame, this.scanFrame.width, this.scanFrame.height)),
    );
    this.gate.hold(text);
  }
}
