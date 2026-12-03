import 'fake-indexeddb/auto';
import { strFromU8, unzipSync } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import { newPhoto, Store } from '../src/data/db';
import { buildZip } from '../src/data/export';

let store: Store;
let name: string;
beforeEach(() => {
  name = crypto.randomUUID();
  store = new Store(name);
});

const bytes = (...values: number[]) => new Uint8Array(values).buffer;
const assign = (n: number, replaces: string[] = []) =>
  store.assignNumber({ qrRaw: null, inventoryNumber: n, replaces });

describe('Store', () => {
  it('nimmt einen begonnenen Eintrag nach dem Neuladen wieder auf', async () => {
    const draft = await assign(5);
    const photo = newPhoto(draft.entryId, bytes(1));
    await store.update(draft.entryId, (e) => {
      e.photos.ean = photo.id;
      e.step = 'cover';
    }, [photo]);
    const reloaded = new Store(name);
    expect(await reloaded.getActive()).toMatchObject({ inventoryNumber: 5, step: 'cover', status: 'draft' });
    expect(await reloaded.getPhoto(photo.id)).not.toBeNull();
  });

  it('ersetzt den alten Eintrag erst beim Abschließen, samt Fotos', async () => {
    const old = await assign(1);
    const photo = newPhoto(old.entryId, bytes(1));
    await store.finish(old.entryId, (e) => (e.photos.cover = photo.id), [photo]);
    const next = await assign(1, [old.entryId]);
    expect(await store.listEntries()).toHaveLength(2);
    await store.finish(next.entryId);
    expect((await store.listEntries()).map((e) => e.entryId)).toEqual([next.entryId]);
    expect(await store.getPhoto(photo.id)).toBeNull();
    expect(await store.getActive()).toBeNull();
  });

  it('entfernt überschriebene Fotos und setzt die Export-Markierung zurück', async () => {
    const draft = await assign(2);
    const first = newPhoto(draft.entryId, bytes(1));
    const done = await store.finish(draft.entryId, (e) => (e.photos.cover = first.id), [first]);
    await store.markExported([done], 'jetzt');

    const reopened = await store.reopen(done.entryId);
    expect(reopened.exportedAt).toBe('jetzt');
    const second = newPhoto(done.entryId, bytes(2));
    const changed = await store.update(done.entryId, (e) => (e.photos.cover = second.id), [second]);
    expect(changed.exportedAt).toBeNull();
    expect(await store.photoIds()).toEqual(new Set([second.id]));

    await store.markExported([done], 'veraltet');
    expect((await store.getEntry(done.entryId))!.exportedAt).toBeNull();
  });

  it('meldet Fehler statt sie zu verschlucken und schreibt dann nichts', async () => {
    const draft = await assign(3);
    await expect(
      store.update(draft.entryId, () => {
        throw new Error('kaputt');
      }),
    ).rejects.toThrow('kaputt');
    await expect(store.update('gibt-es-nicht', () => {})).rejects.toThrow('nicht gefunden');
    expect(await store.getActive()).toMatchObject({ inventoryNumber: 3 });
  });
});

describe('buildZip', () => {
  it('enthält Manifest, Diagnose und Fotos unkomprimiert', async () => {
    const draft = await assign(9);
    const photo = newPhoto(draft.entryId, bytes(0xff, 0xd8, 0xff));
    const done = await store.finish(draft.entryId, (e) => (e.photos.cover = photo.id), [photo]);
    const { blob } = await buildZip(store, [done], { attempts: [] }, '2026-12-05T18:00:00.000Z');
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual([
      'diagnostics.json',
      'manifest.json',
      `photos/${done.entryId}-cover.jpg`,
    ]);
    expect([...files[`photos/${done.entryId}-cover.jpg`]!]).toEqual([0xff, 0xd8, 0xff]);
    expect(JSON.parse(strFromU8(files['manifest.json']!)).entries[0].inventoryNumber).toBe(9);
  });
});
