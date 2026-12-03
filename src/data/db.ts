import { allPhotoIds, type Entry, type Photo } from '../domain/types';

export const DB_NAME = 'spiele-erfassung';
// Schema-Änderungen nur additiv: vorhandene Daten müssen jedes Update überleben.
const DB_VERSION = 1;
const STORES = ['entries', 'photos', 'meta', 'log'] as const;

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export function newPhoto(entryId: string, data: ArrayBuffer): Photo {
  return { id: crypto.randomUUID(), entryId, data, createdAt: new Date().toISOString() };
}

function newDraft(): Entry {
  return {
    entryId: crypto.randomUUID(),
    capturedAt: new Date().toISOString(),
    status: 'draft',
    step: 'qr',
    rev: 0,
    exportedAt: null,
    qrRaw: null,
    inventoryNumber: null,
    ean: null,
    eanSource: null,
    photos: { ean: null, cover: null, extra: [] },
    note: '',
    replaces: [],
  };
}

const contentOf = (e: Entry): string =>
  JSON.stringify([e.qrRaw, e.inventoryNumber, e.ean, e.eanSource, e.photos, e.note]);

export interface NumberInput {
  qrRaw: string | null;
  inventoryNumber: number | null;
  replaces: string[];
}

export class Store {
  private connection: Promise<IDBDatabase> | null = null;

  constructor(private readonly name = DB_NAME) {}

  private connect(): Promise<IDBDatabase> {
    this.connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(this.name, DB_VERSION);
      open.onupgradeneeded = () => {
        const db = open.result;
        db.createObjectStore('entries', { keyPath: 'entryId' });
        db.createObjectStore('photos', { keyPath: 'id' });
        db.createObjectStore('meta');
        db.createObjectStore('log', { autoIncrement: true });
      };
      open.onsuccess = () => {
        const db = open.result;
        db.onversionchange = () => this.reset();
        db.onclose = () => (this.connection = null);
        resolve(db);
      };
      open.onerror = () => reject(open.error);
    }).catch((error) => {
      this.connection = null;
      throw error;
    });
    return this.connection;
  }

  private reset(): void {
    const old = this.connection;
    this.connection = null;
    old?.then((db) => db.close()).catch(() => {});
  }

  private async begin(mode: IDBTransactionMode): Promise<IDBTransaction> {
    const open = async () =>
      (await this.connect()).transaction(STORES, mode, { durability: 'strict' });
    try {
      return await open();
    } catch {
      // iOS verliert nach dem Hintergrund gelegentlich die Verbindung.
      this.reset();
      return open();
    }
  }

  /** Löst erst auf, wenn die Transaktion wirklich abgeschlossen ist. */
  private async tx<T>(mode: IDBTransactionMode, fn: (t: IDBTransaction) => Promise<T>): Promise<T> {
    const t = await this.begin(mode);
    const done = new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onabort = () => reject(t.error ?? new Error('Transaktion abgebrochen'));
    });
    done.catch(() => {});
    try {
      const result = await fn(t);
      await done;
      return result;
    } catch (error) {
      try {
        t.abort();
      } catch {
        /* bereits beendet */
      }
      this.reset();
      throw error;
    }
  }

  private async load(t: IDBTransaction, entryId: string): Promise<Entry> {
    const entry = await request<Entry | undefined>(t.objectStore('entries').get(entryId));
    if (!entry) throw new Error(`Eintrag ${entryId} nicht gefunden`);
    return entry;
  }

  private async activeIn(t: IDBTransaction): Promise<Entry | null> {
    const id = await request<string | undefined>(t.objectStore('meta').get('activeId'));
    if (!id) return null;
    return (await request<Entry | undefined>(t.objectStore('entries').get(id))) ?? null;
  }

  private async remove(t: IDBTransaction, entryIds: string[]): Promise<void> {
    const activeId = await request<string | undefined>(t.objectStore('meta').get('activeId'));
    for (const id of entryIds) {
      const entry = await request<Entry | undefined>(t.objectStore('entries').get(id));
      if (!entry) continue;
      for (const photoId of allPhotoIds(entry)) await request(t.objectStore('photos').delete(photoId));
      await request(t.objectStore('entries').delete(id));
      if (id === activeId) await request(t.objectStore('meta').delete('activeId'));
    }
  }

  /** Schreibt Änderung und neue Fotos atomar; nicht mehr referenzierte Fotos werden entfernt. */
  private async apply(
    t: IDBTransaction,
    entry: Entry,
    mutate: (e: Entry) => void,
    photos: Photo[],
  ): Promise<Entry> {
    const before = contentOf(entry);
    const oldPhotos = allPhotoIds(entry);
    mutate(entry);
    if (contentOf(entry) !== before) {
      entry.rev++;
      entry.exportedAt = null;
    }
    const kept = new Set(allPhotoIds(entry));
    for (const photo of photos) await request(t.objectStore('photos').put(photo));
    for (const id of oldPhotos) {
      if (!kept.has(id)) await request(t.objectStore('photos').delete(id));
    }
    await request(t.objectStore('entries').put(entry));
    return entry;
  }

  getActive(): Promise<Entry | null> {
    return this.tx('readonly', (t) => this.activeIn(t));
  }

  getEntry(entryId: string): Promise<Entry | null> {
    return this.tx('readonly', async (t) =>
      (await request<Entry | undefined>(t.objectStore('entries').get(entryId))) ?? null,
    );
  }

  /** Neueste zuerst. */
  listEntries(): Promise<Entry[]> {
    return this.tx('readonly', async (t) => {
      const all = await request<Entry[]>(t.objectStore('entries').getAll());
      return all.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
    });
  }

  /** Schritt 1: setzt die Nummer im offenen Eintrag oder legt einen neuen Entwurf an. */
  assignNumber(input: NumberInput): Promise<Entry> {
    return this.tx('readwrite', async (t) => {
      const entry = (await this.activeIn(t)) ?? newDraft();
      await request(t.objectStore('meta').put(entry.entryId, 'activeId'));
      return this.apply(
        t,
        entry,
        (e) => {
          e.qrRaw = input.qrRaw;
          e.inventoryNumber = input.inventoryNumber;
          e.replaces = input.replaces;
          e.step = 'ean';
        },
        [],
      );
    });
  }

  update(entryId: string, mutate: (e: Entry) => void, photos: Photo[] = []): Promise<Entry> {
    return this.tx('readwrite', async (t) =>
      this.apply(t, await this.load(t, entryId), mutate, photos),
    );
  }

  /** Schließt den Eintrag ab, löscht ersetzte Einträge und gibt Schritt 1 wieder frei. */
  finish(entryId: string, mutate: (e: Entry) => void = () => {}, photos: Photo[] = []): Promise<Entry> {
    return this.tx('readwrite', async (t) => {
      const entry = await this.load(t, entryId);
      await this.remove(t, entry.replaces.filter((id) => id !== entryId));
      await request(t.objectStore('meta').delete('activeId'));
      return this.apply(
        t,
        entry,
        (e) => {
          mutate(e);
          e.status = 'complete';
          e.step = 'cover';
          e.eanSource ??= 'none';
          e.replaces = [];
        },
        photos,
      );
    });
  }

  /** Abgeschlossenen Eintrag zum Korrigieren öffnen; er bleibt dabei exportierbar. */
  reopen(entryId: string): Promise<Entry> {
    return this.tx('readwrite', async (t) => {
      const active = await this.activeIn(t);
      if (active && active.status === 'draft') throw new Error('Es ist noch ein Eintrag offen');
      const entry = await this.load(t, entryId);
      await request(t.objectStore('meta').put(entryId, 'activeId'));
      return this.apply(t, entry, (e) => (e.step = 'cover'), []);
    });
  }

  delete(entryIds: string[]): Promise<void> {
    return this.tx('readwrite', (t) => this.remove(t, entryIds));
  }

  /** Markiert nur Einträge, die sich seit dem Erstellen des ZIPs nicht geändert haben. */
  markExported(exported: Pick<Entry, 'entryId' | 'rev'>[], at: string): Promise<void> {
    return this.tx('readwrite', async (t) => {
      for (const { entryId, rev } of exported) {
        const entry = await request<Entry | undefined>(t.objectStore('entries').get(entryId));
        if (entry && entry.rev === rev) {
          await request(t.objectStore('entries').put({ ...entry, exportedAt: at }));
        }
      }
    });
  }

  getPhoto(id: string): Promise<Photo | null> {
    return this.tx('readonly', async (t) =>
      (await request<Photo | undefined>(t.objectStore('photos').get(id))) ?? null,
    );
  }

  photoIds(): Promise<Set<string>> {
    return this.tx('readonly', async (t) =>
      new Set((await request(t.objectStore('photos').getAllKeys())) as string[]),
    );
  }

  addLog(record: object): Promise<void> {
    return this.tx('readwrite', async (t) => {
      await request(t.objectStore('log').add(record));
    });
  }

  getLog(): Promise<object[]> {
    return this.tx('readonly', (t) => request<object[]>(t.objectStore('log').getAll()));
  }
}
