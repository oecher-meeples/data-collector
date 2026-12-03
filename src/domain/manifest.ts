import type { EanSource, Entry } from './types';

export const SCHEMA_VERSION = 1;
export const CHUNK_SIZE = 75;

export interface ManifestEntry {
  entryId: string;
  capturedAt: string;
  qrRaw: string | null;
  inventoryNumber: number | null;
  ean: string | null;
  eanSource: EanSource;
  photos: { ean: string | null; cover: string | null; extra: string[] };
  note: string | null;
}

export interface Manifest {
  schemaVersion: number;
  exportedAt: string;
  entries: ManifestEntry[];
}

export interface PhotoFile {
  path: string;
  photoId: string;
}

/** `available` enthält nur Foto-IDs, die wirklich vorhanden sind; fehlende werden gemeldet. */
export function buildManifest(
  entries: Entry[],
  exportedAt: string,
  available: ReadonlySet<string>,
): { manifest: Manifest; files: PhotoFile[]; missing: string[] } {
  const files: PhotoFile[] = [];
  const missing: string[] = [];

  const manifestEntries = entries.map((e): ManifestEntry => {
    const add = (photoId: string | null, suffix: string): string | null => {
      if (photoId === null) return null;
      const path = `photos/${e.entryId}-${suffix}.jpg`;
      if (!available.has(photoId)) {
        missing.push(path);
        return null;
      }
      files.push({ path, photoId });
      return path;
    };
    return {
      entryId: e.entryId,
      capturedAt: e.capturedAt,
      qrRaw: e.qrRaw,
      inventoryNumber: e.inventoryNumber,
      ean: e.ean,
      eanSource: e.eanSource ?? 'none',
      photos: {
        ean: add(e.photos.ean, 'ean'),
        cover: add(e.photos.cover, 'cover'),
        extra: e.photos.extra
          .map((id, i) => add(id, `extra-${i + 1}`))
          .filter((p): p is string => p !== null),
      },
      note: e.note.trim() || null,
    };
  });

  return {
    manifest: { schemaVersion: SCHEMA_VERSION, exportedAt, entries: manifestEntries },
    files,
    missing,
  };
}

export function chunk<T>(items: T[], size = CHUNK_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}
