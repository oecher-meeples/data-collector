import { strToU8, Zip, ZipPassThrough } from 'fflate';
import { buildManifest } from '../domain/manifest';
import type { Entry } from '../domain/types';
import type { Store } from './db';

export interface ZipResult {
  blob: Blob;
  missing: string[];
}

/** Unkomprimiertes ZIP; Fotos werden einzeln gelesen, um den Arbeitsspeicher zu schonen. */
export async function buildZip(
  store: Store,
  entries: Entry[],
  diagnostics: object,
  exportedAt: string,
): Promise<ZipResult> {
  const { manifest, files, missing } = buildManifest(entries, exportedAt, await store.photoIds());
  const parts: Blob[] = [];
  let failure: Error | null = null;
  const zip = new Zip((error, data) => {
    if (error) failure = error;
    else parts.push(new Blob([data as Uint8Array<ArrayBuffer>]));
  });
  const add = (path: string, data: Uint8Array) => {
    const file = new ZipPassThrough(path);
    zip.add(file);
    file.push(data, true);
  };

  for (const { path, photoId } of files) {
    const photo = await store.getPhoto(photoId);
    if (!photo) throw new Error(`Foto ${path} ist während des Exports verschwunden`);
    add(path, new Uint8Array(photo.data));
  }
  add('manifest.json', strToU8(JSON.stringify(manifest, null, 2)));
  add('diagnostics.json', strToU8(JSON.stringify({ ...diagnostics, missingPhotos: missing })));
  zip.end();

  if (failure) throw failure;
  return { blob: new Blob(parts, { type: 'application/zip' }), missing };
}

export function zipName(exportedAt: string, part: number, parts: number): string {
  const d = new Date(exportedAt);
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return `spiele-erfassung_${stamp}_teil-${part}-von-${parts}.zip`;
}
