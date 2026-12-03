import type { Store } from '../data/db';
import type { Entry } from '../domain/types';
import { entryLabel } from '../domain/types';
import { h } from './dom';

export function eanText(entry: Entry): string {
  switch (entry.eanSource) {
    case 'scan':
    case 'manual':
      return `EAN ${entry.ean}${entry.eanSource === 'manual' ? ' (getippt)' : ''}`;
    case 'photo-only':
      return 'EAN nur als Foto';
    case 'none':
      return 'keine EAN';
    default:
      return 'EAN offen';
  }
}

export const timeText = (iso: string): string =>
  new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export const summary = (entry: Entry): string =>
  `${entryLabel(entry)} · ${eanText(entry)} · ${timeText(entry.capturedAt)}`;

export async function photoUrl(store: Store, photoId: string): Promise<string | null> {
  const photo = await store.getPhoto(photoId);
  return photo ? URL.createObjectURL(new Blob([photo.data], { type: 'image/jpeg' })) : null;
}

/** Vorschaubilder aller Fotos eines Eintrags; Tippen öffnet das Foto. */
export function thumbnails(
  store: Store,
  entry: Entry,
  onOpen: (url: string, photoId: string) => void,
): HTMLDivElement {
  const photos: [string | null, string][] = [
    [entry.photos.ean, 'EAN'],
    [entry.photos.cover, 'Cover'],
    ...entry.photos.extra.map((id, i): [string, string] => [id, `Extra ${i + 1}`]),
  ];
  const strip = h('div', { className: 'thumbs' });
  for (const [photoId, label] of photos) {
    if (!photoId) continue;
    const image = h('img', { alt: label });
    const tile = h('figure', {}, image, h('figcaption', {}, label));
    tile.onclick = async () => {
      const url = await photoUrl(store, photoId);
      if (url) onOpen(url, photoId);
    };
    strip.append(tile);
    photoUrl(store, photoId)
      .then((url) => {
        if (!url) return tile.classList.add('broken');
        image.onload = () => URL.revokeObjectURL(url);
        image.src = url;
      })
      .catch(() => tile.classList.add('broken'));
  }
  return strip;
}
