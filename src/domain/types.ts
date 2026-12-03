export type Step = 'qr' | 'ean' | 'cover';
export type EanSource = 'scan' | 'manual' | 'photo-only' | 'none';

export interface Entry {
  entryId: string;
  capturedAt: string;
  status: 'draft' | 'complete';
  step: Step;
  /** Wird bei jeder Änderung erhöht; schützt die Export-Markierung vor Überschneidungen. */
  rev: number;
  exportedAt: string | null;
  qrRaw: string | null;
  inventoryNumber: number | null;
  ean: string | null;
  eanSource: EanSource | null;
  photos: { ean: string | null; cover: string | null; extra: string[] };
  note: string;
  /** Einträge, die beim Abschließen ersetzt (gelöscht) werden. */
  replaces: string[];
}

export interface Photo {
  id: string;
  entryId: string;
  /** ArrayBuffer statt Blob: Blobs in IndexedDB sind auf iOS unzuverlässig. */
  data: ArrayBuffer;
  createdAt: string;
}

export function allPhotoIds(entry: Entry): string[] {
  const { ean, cover, extra } = entry.photos;
  return [ean, cover, ...extra].filter((id): id is string => id !== null);
}

export function entryLabel(entry: Entry): string {
  return entry.inventoryNumber !== null
    ? `#${entry.inventoryNumber}`
    : `ohne Nr. ${entry.entryId.slice(0, 6).toUpperCase()}`;
}
