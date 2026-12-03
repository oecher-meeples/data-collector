import { entryLabel, type Entry } from '../domain/types';
import type { App } from './app';
import type { CaptureView } from './capture';
import { button, h, row } from './dom';
import { eanText, thumbnails, timeText } from './entries';
import { openSheet, showImage } from './overlay';

const state = (e: Entry): string => (e.status === 'draft' ? 'offen' : e.exportedAt ? 'exportiert' : 'neu');

const matches = (e: Entry, query: string): boolean =>
  [entryLabel(e), e.ean, e.note, e.qrRaw].some((v) => v?.toLowerCase().includes(query));

export function openList(app: App, capture: CaptureView, onClose: () => void): void {
  const search = h('input', { type: 'search', placeholder: 'Nummer, EAN oder Notiz suchen', className: 'search' });
  const list = h('div', { className: 'list' });
  const sheet = openSheet('Einträge', onClose);
  sheet.body.append(search, list);

  let entries: Entry[] = [];
  const render = () => {
    const query = search.value.trim().toLowerCase().replace(/^#/, '');
    const hits = query ? entries.filter((e) => matches(e, query)) : entries;
    list.replaceChildren(
      ...(hits.length ? hits.map(item) : [h('p', { className: 'note' }, 'Keine Einträge.')]),
    );
  };
  const item = (e: Entry) => {
    const element = button('', () => openEntry(e), `item ${state(e)}`);
    element.replaceChildren(
      h('strong', {}, entryLabel(e)),
      h('span', {}, eanText(e)),
      h('small', {}, `${timeText(e.capturedAt)} · ${state(e)}${e.note ? ' · 📝' : ''}`),
    );
    return element;
  };

  const openEntry = (e: Entry) => {
    const detail = openSheet(entryLabel(e));
    const leave = () => {
      detail.close();
      sheet.close();
    };
    detail.body.append(
      h('p', {}, `${eanText(e)} · ${timeText(e.capturedAt)} · ${state(e)}`),
      h('p', { className: 'note' }, e.qrRaw ?? 'ohne QR-Scan erfasst'),
      h('p', {}, e.note),
      thumbnails(app.store, e, (url) => showImage(url, [])),
      row(
        button('✎ Korrigieren', () => {
          leave();
          capture.correct(e);
        }, 'primary big'),
        button('🗑 Löschen', () => {
          leave();
          void capture.remove(e);
        }, 'danger big'),
      ),
    );
  };

  search.addEventListener('input', render);
  app.store
    .listEntries()
    .then((all) => {
      entries = all;
      render();
    })
    .catch((error) => app.storageProblem(error));
}
