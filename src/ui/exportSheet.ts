import { buildZip, zipName } from '../data/export';
import { requestPersistence, storageInfo } from '../device/system';
import { chunk, CHUNK_SIZE } from '../domain/manifest';
import type { Entry } from '../domain/types';
import type { App } from './app';
import { button, h, row } from './dom';
import { confirmTwice, guarded, openSheet, toast } from './overlay';

const megabytes = (bytes: number | null): string =>
  bytes === null ? '?' : `${(bytes / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;

function download(file: File): void {
  const url = URL.createObjectURL(file);
  const link = h('a', { href: url, download: file.name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function openExport(app: App, onClose: () => void): void {
  const sheet = openSheet('Export & Verwaltung', onClose);
  const exportBox = h('section');
  const parts = h('div', { className: 'parts' });
  const storageBox = h('section');
  const deleteBox = h('section');
  const appBox = h('section');
  sheet.body.append(exportBox, parts, storageBox, appBox, deleteBox);

  /** Es liegt immer nur ein fertiges ZIP im Arbeitsspeicher. */
  let releasePrevious = () => {};

  function planExport(entries: Entry[]): void {
    releasePrevious();
    const exportedAt = new Date().toISOString();
    const chunks = chunk([...entries].sort((a, b) => a.capturedAt.localeCompare(b.capturedAt)));
    const builders = chunks.map((items, index) => part(items, exportedAt, index + 1, chunks.length));
    parts.replaceChildren(...builders.map((b) => b.element));
    void builders[0]?.build();
  }

  function part(items: Entry[], exportedAt: string, number: number, total: number) {
    const title = h('strong', {}, `Teil ${number} von ${total} · ${items.length} Einträge`);
    const status = h('p', { className: 'note' });
    const actions = h('div', { className: 'row' });
    const element = h('div', { className: 'part' }, title, status, actions);
    const buildButton = () => actions.replaceChildren(button('ZIP erstellen', () => void build()));

    async function build(): Promise<void> {
      releasePrevious();
      releasePrevious = buildButton;
      actions.replaceChildren();
      status.textContent = 'ZIP wird erstellt …';
      try {
        const ids = new Set(items.map((e) => e.entryId));
        const current = (await app.store.listEntries()).filter((e) => ids.has(e.entryId)).reverse();
        const report = await app.diag.report(exportedAt, { part: number, parts: total });
        const { blob, missing } = await buildZip(app.store, current, report, exportedAt);
        const file = new File([blob], zipName(exportedAt, number, total), { type: 'application/zip' });
        const warning = missing.length ? ` ⚠ ${missing.length} Foto(s) fehlen!` : '';
        status.textContent = `${file.name} · ${megabytes(file.size)}${warning}`;

        const done = async () => {
          const marked = await guarded('Export-Markierung', () =>
            app.store.markExported(current, new Date().toISOString()),
          );
          if (!marked) return;
          element.classList.add('done');
          title.textContent = `✓ Teil ${number} von ${total} · ${current.length} Einträge`;
          await renderSections();
        };
        const share = async () => {
          try {
            await navigator.share({ files: [file], title: file.name });
            await done();
          } catch (error) {
            if ((error as Error).name === 'AbortError') return;
            app.diag.problem('share', error);
            toast('Teilen nicht möglich – bitte „Herunterladen“ nutzen', 'bad');
          }
        };
        const canShare = navigator.canShare?.({ files: [file] }) ?? false;
        actions.replaceChildren(
          ...(canShare ? [button('Teilen', () => void share(), 'primary big')] : []),
          button('Herunterladen', () => {
            download(file);
            void done();
          }, canShare ? 'big' : 'primary big'),
        );
      } catch (error) {
        app.diag.problem('export', error);
        status.textContent = `⚠ Export fehlgeschlagen: ${(error as Error).message}`;
        buildButton();
      }
    }

    buildButton();
    return { element, build };
  }

  async function deleteEntries(title: string, entries: Entry[]): Promise<void> {
    const open = entries.filter((e) => e.exportedAt === null).length;
    const message = `${entries.length} Einträge samt Fotos.${open ? ` Davon ${open} NICHT exportiert!` : ' Sind die ZIP-Dateien am Rechner geprüft?'}`;
    if (!(await confirmTwice(title, message))) return;
    if (await guarded('Löschen', () => app.store.delete(entries.map((e) => e.entryId)))) {
      parts.replaceChildren();
      releasePrevious = () => {};
      await renderSections();
    }
  }

  async function renderSections(): Promise<void> {
    const all = await app.store.listEntries();
    const complete = all.filter((e) => e.status === 'complete');
    const fresh = complete.filter((e) => e.exportedAt === null);
    const exported = complete.filter((e) => e.exportedAt !== null);
    const drafts = all.length - complete.length;
    exportBox.replaceChildren(
      h('h3', {}, 'Export'),
      h('p', {}, `${complete.length} erfasst · ${fresh.length} nicht exportiert · max. ${CHUNK_SIZE} je ZIP`),
      h('p', { className: 'warn', hidden: drafts === 0 }, '⚠ 1 offener Eintrag wird erst nach „Fertig“ exportiert.'),
      row(
        button(`Nur neue (${fresh.length})`, () => planExport(fresh), 'primary big', fresh.length === 0),
        button(`Alle erneut (${complete.length})`, () => planExport(complete), 'big', complete.length === 0),
      ),
    );

    const info = await storageInfo();
    const persisted = info.persisted === null ? 'unbekannt' : info.persisted ? 'ja ✓' : 'NEIN';
    storageBox.replaceChildren(
      h('h3', {}, 'Speicher'),
      h('p', {}, `Belegt: ${megabytes(info.usage)} von ${megabytes(info.quota)} · dauerhaft: ${persisted}`),
      ...(info.persisted === false
        ? [button('Dauerhaften Speicher anfordern', () => void requestPersistence().then(renderSections))]
        : []),
    );

    appBox.replaceChildren(
      h('h3', {}, 'App'),
      h('p', {}, `Version ${__APP_VERSION__} · offline bereit: ${app.updates.offlineReady ? 'ja ✓' : 'noch nicht'}`),
      row(
        button('Nach Update suchen', () => void app.updates.check().then(renderSections)),
        ...(app.updates.available ? [button('Jetzt aktualisieren', () => app.updates.apply(), 'primary')] : []),
      ),
    );

    deleteBox.replaceChildren(
      h('h3', {}, 'Löschen'),
      row(
        button(`Exportierte löschen (${exported.length})`, () => void deleteEntries('Exportierte löschen?', exported), 'danger', exported.length === 0),
        button(`Alle löschen (${all.length})`, () => void deleteEntries('ALLE Einträge löschen?', all), 'danger', all.length === 0),
      ),
    );
  }

  renderSections().catch((error) => app.storageProblem(error));
}
