import { describe, expect, it } from 'vitest';
import { isValidEan, normalizeTypedEan } from '../src/domain/ean';
import { buildManifest, chunk } from '../src/domain/manifest';
import { parseQr } from '../src/domain/qr';
import type { Entry } from '../src/domain/types';

const url = (id: string) => `https://short.oecher-meeples.org/id/${id}`;

describe('parseQr', () => {
  it('extrahiert die Inventarnummer und behält den Rohtext', () => {
    expect(parseQr(url('inv-123'))).toEqual({ ok: true, raw: url('inv-123'), inventoryNumber: 123 });
    expect(parseQr(`${url('inv-0042')}/\n`)).toMatchObject({ ok: true, inventoryNumber: 42 });
    expect(parseQr(url('inv-7').toUpperCase())).toMatchObject({ ok: true, inventoryNumber: 7 });
  });

  it.each([
    [url('box-12'), 'Kisten-Code'],
    [url('shelf-3'), 'Regal-Code'],
    [url('inv-'), 'Anderer Code'],
    [url('inv-12a'), 'Ungültige Inventarnummer'],
    [url('inv-0'), 'Ungültige Inventarnummer'],
    ['https://example.org/id/inv-1', 'Unbekannter Code'],
    ['https://short.oecher-meeples.org.evil.test/id/inv-1', 'Unbekannter Code'],
    ['4006381333931', 'Unbekannter Code'],
  ])('lehnt %s ab', (raw, reason) => {
    const result = parseQr(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain(reason);
  });
});

describe('EAN-Prüfziffer', () => {
  it.each(['4006381333931', '5901234123457', '96385074', '73513537', '0036000291452'])(
    'akzeptiert %s',
    (code) => expect(isValidEan(code)).toBe(true),
  );
  it.each(['4006381333932', '96385075', '123', '400638133393a', '', '036000291452'])(
    'lehnt "%s" ab',
    (code) => expect(isValidEan(code)).toBe(false),
  );
  it('ergänzt eingetippte UPC-A zur EAN-13', () => {
    expect(normalizeTypedEan('036000291452')).toBe('0036000291452');
    expect(normalizeTypedEan('036000291453')).toBeNull();
  });
});

const entry: Entry = {
  entryId: 'abc',
  capturedAt: '2026-12-05T10:00:00.000Z',
  status: 'complete',
  step: 'cover',
  rev: 3,
  exportedAt: null,
  qrRaw: url('inv-123'),
  inventoryNumber: 123,
  ean: '4006381333931',
  eanSource: 'scan',
  photos: { ean: 'p1', cover: 'p2', extra: ['p3', 'p4'] },
  note: '  ',
  replaces: [],
};

describe('Export-Manifest', () => {
  it('entspricht dem Schema ohne interne Felder', () => {
    const at = '2026-12-05T18:00:00.000Z';
    const { manifest, files, missing } = buildManifest([entry], at, new Set(['p1', 'p2', 'p3', 'p4']));
    expect(manifest).toEqual({
      schemaVersion: 1,
      exportedAt: at,
      entries: [
        {
          entryId: 'abc',
          capturedAt: entry.capturedAt,
          qrRaw: entry.qrRaw,
          inventoryNumber: 123,
          ean: '4006381333931',
          eanSource: 'scan',
          photos: {
            ean: 'photos/abc-ean.jpg',
            cover: 'photos/abc-cover.jpg',
            extra: ['photos/abc-extra-1.jpg', 'photos/abc-extra-2.jpg'],
          },
          note: null,
        },
      ],
    });
    expect(files.map((f) => f.photoId)).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(missing).toEqual([]);
  });

  it('meldet fehlende Fotos statt tote Pfade zu schreiben', () => {
    const { manifest, missing } = buildManifest([entry], 'x', new Set(['p1', 'p4']));
    expect(manifest.entries[0]!.photos).toEqual({
      ean: 'photos/abc-ean.jpg',
      cover: null,
      extra: ['photos/abc-extra-2.jpg'],
    });
    expect(missing).toEqual(['photos/abc-cover.jpg', 'photos/abc-extra-1.jpg']);
  });

  it('teilt in Blöcke von höchstens 75', () => {
    expect(chunk(Array.from({ length: 160 }, (_, i) => i)).map((c) => c.length)).toEqual([75, 75, 10]);
    expect(chunk([])).toEqual([]);
  });
});
