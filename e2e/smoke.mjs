// Browser-Prüfung des Builds in Chrome mit simulierter Kamera: npm run build && npm run e2e
import zxing from '@zxing/library';
import { strFromU8, unzipSync } from 'fflate';
// ZXing liegt für Node als CommonJS vor.
const { BarcodeFormat, QRCodeWriter } = zxing;
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { chromium } from 'playwright-core';

const OUT = 'e2e/out';
const BASE = '/data-collector/';
const PORT = 4517;
const URL_ = `http://localhost:${PORT}${BASE}`;
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// ---------- Server unter einem Unterpfad wie bei GitHub Pages ----------
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
let swSuffix = '';
let server;
const startServer = () =>
  new Promise((resolve) => {
    server = createServer((req, res) => {
      const path = new URL(req.url, URL_).pathname;
      if (!path.startsWith(BASE)) return res.writeHead(404).end();
      const file = path.slice(BASE.length) || 'index.html';
      try {
        let body = readFileSync(join('dist', file));
        if (file === 'sw.js') body = body + swSuffix;
        res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
      } catch {
        res.writeHead(404).end();
      }
    }).listen(PORT, resolve);
  });
const stopServer = () =>
  new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  });

// ---------- Testbilder ----------
const qr = (text) => {
  const m = new QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0, new Map());
  const rows = Array.from({ length: m.getHeight() }, (_, y) =>
    Array.from({ length: m.getWidth() }, (_, x) => (m.get(x, y) ? '1' : '0')).join(''));
  return { type: 'qr', rows };
};
const inv = (id) => qr(`https://short.oecher-meeples.org/id/${id}`);
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const R = L.map((c) => [...c].map((b) => (b === '1' ? '0' : '1')).join(''));
const G = R.map((c) => [...c].reverse().join(''));
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLL', 'LGLGGL', 'LGGLGL'];
const ean = (code, rotate = false) => {
  const d = [...code].map(Number);
  const half = d.length === 13 ? 6 : 4;
  const left = d.slice(d.length - 2 * half, d.length - half);
  const bits =
    '101' +
    left.map((n, i) => (d.length === 13 && PARITY[d[0]][i] === 'G' ? G[n] : L[n])).join('') +
    '01010' +
    d.slice(-half).map((n) => R[n]).join('') +
    '101';
  return { type: 'ean', bits, rotate };
};
const cover = { type: 'cover' };
const blank = { type: 'blank' };

function fakeCamera() {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  const c = canvas.getContext('2d');
  let tick = 0;
  const draw = () => {
    const scene = JSON.parse(sessionStorage.getItem('scene') ?? '{"type":"blank"}');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, 1080, 1920);
    c.fillStyle = '#000';
    if (scene.type === 'qr') {
      const size = Math.floor(600 / scene.rows.length);
      const off = (1080 - size * scene.rows.length) / 2;
      scene.rows.forEach((r, y) => [...r].forEach((b, x) => b === '1' && c.fillRect(off + x * size, 960 - (size * scene.rows.length) / 2 + y * size, size, size)));
    } else if (scene.type === 'ean') {
      c.save();
      c.translate(540, 960);
      if (scene.rotate) c.rotate(Math.PI / 2);
      [...scene.bits].forEach((b, i) => b === '1' && c.fillRect((i - scene.bits.length / 2) * 7, -180, 7, 360));
      c.restore();
    } else if (scene.type === 'cover') {
      const g = c.createLinearGradient(0, 0, 1080, 1920);
      g.addColorStop(0, '#7c3aed');
      g.addColorStop(1, '#f59e0b');
      c.fillStyle = g;
      c.fillRect(0, 0, 1080, 1920);
      c.fillStyle = '#fff';
      c.font = 'bold 110px sans-serif';
      c.fillText('TESTSPIEL', 220, 960);
    }
    c.fillStyle = tick++ % 2 ? '#fefefe' : '#fdfdfd';
    c.fillRect(0, 0, 4, 4);
  };
  setInterval(draw, 60);
  navigator.mediaDevices.getUserMedia = async () => {
    draw();
    window.__streams = (window.__streams ?? 0) + 1;
    return canvas.captureStream(20);
  };
}

// ---------- Hilfen ----------
await startServer();
const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, acceptDownloads: true });
await context.addInitScript(fakeCamera);
const page = await context.newPage();
page.setDefaultTimeout(15000);
const problems = [];
const external = [];
page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
page.on('pageerror', (e) => problems.push(e.message));
context.on('request', (r) => !/^(blob|data):/.test(r.url()) && !r.url().startsWith(`http://localhost:${PORT}/`) && external.push(r.url()));

const show = (scene) => page.evaluate((s) => sessionStorage.setItem('scene', JSON.stringify(s)), scene);
const tap = (name) => page.getByRole('button', { name }).last().click();
const text = (selector) => page.locator(selector).first().textContent();
const until = async (selector, pattern) => {
  await page.waitForFunction(([s, p]) => new RegExp(p).test(document.querySelector(s)?.textContent ?? ''), [selector, pattern.source]);
};
const step = (n) => until('header.top h1', new RegExp(`^${n} ·`));
const count = (n, fresh) => until('header.top small', new RegExp(`^${n} erfasst · ${fresh ?? '\\d+'} nicht`));
const dbAll = (store) =>
  page.evaluate((name) => new Promise((resolve, reject) => {
    const open = indexedDB.open('spiele-erfassung');
    open.onsuccess = () => {
      const r = open.result.transaction(name).objectStore(name).getAll();
      r.onsuccess = () => (open.result.close(), resolve(r.result.map((v) => (v.data ? { ...v, data: v.data.byteLength } : v))));
      r.onerror = () => reject(r.error);
    };
  }), store);
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
const ok = (message) => console.log('✓', message);

try {
  await page.goto(URL_);
  await step(1);
  await page.locator('.camera-message').waitFor({ state: 'hidden' });
  await shot('01-start');

  await show(inv('box-12'));
  await until('.scan-hint', /Kisten-Code/);
  assert.equal((await dbAll('entries')).length, 0);
  ok('Fremdcode (box-) abgelehnt');

  await show(inv('inv-123'));
  await step(2);
  assert.equal(await text('.number'), '#123');
  await shot('02-ean');
  ok('QR erkannt');

  await page.reload();
  await step(2);
  assert.equal(await text('.number'), '#123');
  ok('Neuladen in Schritt 2 setzt fort');

  await show(ean('4006381333931'));
  await step(3);
  let [entry] = await dbAll('entries');
  assert.equal(entry.ean, '4006381333931');
  assert.equal(entry.eanSource, 'scan');
  assert.ok(entry.photos.ean);
  ok('EAN-13 erkannt, Bild gespeichert');

  await show(cover);
  await page.waitForTimeout(300);
  await tap('Cover + weitere');
  await page.locator('.thumbs figure').nth(1).waitFor();
  await tap('＋ Zusatzfoto');
  await page.locator('.thumbs figure').nth(2).waitFor();
  await tap('📝 Notiz');
  await page.locator('textarea').fill('Anleitung fehlt');
  await page.waitForTimeout(300);
  await page.reload(); // mitten in der Notiz
  await step(3);
  await page.locator('.thumbs figure').nth(2).waitFor();
  await until('.panel .note', /Anleitung fehlt/);
  await page.waitForTimeout(500);
  assert.deepEqual(
    await page.evaluate(() => [getComputedStyle(document.querySelector('video')).objectFit, getComputedStyle(document.querySelector('.guide')).display]),
    ['contain', 'none'],
    'Cover-Vorschau zeigt das ganze Bild ohne Rahmen',
  );
  await shot('03-cover');
  ok('Neuladen in Schritt 3 behält Fotos und Notiz');
  await tap('Fertig ✓');
  await step(1);
  await count(1, 1);
  const photos = await dbAll('photos');
  assert.equal(photos.length, 3);
  assert.ok(photos.every((p) => p.data > 1000));

  await show(blank);
  await page.waitForTimeout(1800);
  await show(inv('inv-123'));
  await page.getByText('#123 bereits erfasst').waitFor();
  await shot('04-duplikat');
  await tap('Abbrechen');
  await page.waitForTimeout(2500);
  assert.equal(await page.locator('.overlay').count(), 0, 'Dialog darf nicht sofort wiederkommen');
  ok('Duplikat-Dialog, Abbrechen ohne Wiederauslösen');

  await show(blank);
  await tap('⌨ Nummer eingeben');
  for (const k of '124') await page.locator('.keys button', { hasText: k }).click();
  await tap('OK');
  await step(2);
  await show(ean('96385074'));
  await step(3);
  await show(cover);
  await page.waitForTimeout(300);
  await tap('📷 Cover → Fertig');
  await count(2, 2);
  ok('Manuelle Nummer, EAN-8, Cover → Fertig');

  await show(blank);
  await tap('Ohne Nummer');
  await step(2);
  await tap('⌨ EAN eintippen');
  for (const k of '4006381333932') await page.locator('.keys button', { hasText: k }).click();
  assert.ok(await page.getByRole('button', { name: 'OK' }).isDisabled());
  await page.locator('.keys button', { hasText: '⌫' }).click();
  await page.locator('.keys button', { hasText: '1' }).click();
  await shot('05-keypad');
  await tap('OK');
  await step(3);
  await tap('Überspringen');
  await count(3, 3);
  ok('Ohne Nummer, EAN getippt mit Prüfziffer, Cover übersprungen');

  await tap('Ohne Nummer');
  await step(2);
  await show(cover);
  await page.waitForTimeout(300);
  await tap('📷 Nur Foto');
  await step(3);
  await tap('← Zurück');
  await step(2);
  await tap('Keine EAN');
  await step(3);
  await tap('Überspringen');
  await count(4, 4);
  ok('Nur Foto, Zurück, Keine EAN');

  await show(blank);
  await page.waitForTimeout(1800);
  await show(inv('inv-124'));
  await tap('Ersetzen');
  await step(2);
  await show(ean('5901234123457', true));
  await step(3);
  await tap('Überspringen');
  await count(4, 4);
  const all = await dbAll('entries');
  assert.equal(all.filter((e) => e.inventoryNumber === 124).length, 1);
  assert.equal(all.find((e) => e.inventoryNumber === 124).ean, '5901234123457');
  ok('Ersetzen; hochkant liegende EAN erkannt');

  await show(blank);
  await tap('✎ Letzten korrigieren');
  await step(3);
  await tap('← Zurück');
  await step(2);
  await tap('← Zurück');
  await step(1);
  await shot('06-korrektur');
  await tap('Korrektur beenden');
  await count(4, 4);
  await tap('🗑 Letzten löschen');
  await tap('Löschen');
  await tap('Endgültig löschen');
  await count(3, 3);
  ok('Letzten Eintrag korrigieren und löschen');

  // Speicherfehler simulieren
  await page.evaluate(() => {
    window.__put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () { throw new DOMException('voll', 'QuotaExceededError'); };
  });
  await tap('Ohne Nummer');
  await page.getByText('SPEICHERFEHLER').waitFor();
  await shot('07-speicherfehler');
  await page.evaluate(() => (IDBObjectStore.prototype.put = window.__put));
  await tap('Erneut versuchen');
  await step(2);
  await tap('Keine EAN');
  await tap('Überspringen');
  await count(4, 4);
  problems.length = 0; // die absichtlich ausgelösten Meldungen
  ok('Speicherfehler wird angezeigt, Wiederholen speichert');

  // App-Wechsel: Kamera neu starten
  const before = await page.evaluate(() => window.__streams);
  for (const hidden of [true, false]) {
    await page.evaluate((h) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await page.waitForTimeout(400);
  }
  assert.ok((await page.evaluate(() => window.__streams)) > before);
  await page.locator('.camera-message').waitFor({ state: 'hidden' });
  ok('Kamera startet nach App-Wechsel neu');

  // Viele Einträge für den Export
  await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('spiele-erfassung');
    open.onsuccess = () => {
      const t = open.result.transaction(['entries', 'photos'], 'readwrite');
      const source = t.objectStore('photos').getAll();
      source.onsuccess = () => {
        const data = source.result[0].data;
        for (let i = 0; i < 156; i++) {
          const entryId = crypto.randomUUID();
          const photo = crypto.randomUUID();
          t.objectStore('photos').put({ id: photo, entryId, data, createdAt: new Date().toISOString() });
          t.objectStore('entries').put({ entryId, capturedAt: new Date(Date.now() - 1e6 + i).toISOString(), status: 'complete', step: 'cover', rev: 1, exportedAt: null, qrRaw: null, inventoryNumber: 1000 + i, ean: null, eanSource: 'none', photos: { ean: null, cover: photo, extra: [] }, note: '', replaces: [] });
        }
      };
      t.oncomplete = () => (open.result.close(), resolve());
      t.onabort = () => reject(t.error);
    };
  }));
  await page.reload();
  await count(160, 160);

  await tap('Export ⇪');
  await tap('Nur neue (160)');
  await page.locator('.part').nth(2).waitFor();
  const ids = new Set();
  let files = 0;
  for (let i = 0; i < 3; i++) {
    const part = page.locator('.part').nth(i);
    if (i > 0) await part.getByRole('button', { name: 'ZIP erstellen' }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), part.getByRole('button', { name: 'Herunterladen' }).click()]);
    const path = `${OUT}/${download.suggestedFilename()}`;
    await download.saveAs(path);
    await page.locator('.part.done').nth(i).waitFor();
    const zip = unzipSync(readFileSync(path));
    const manifest = JSON.parse(strFromU8(zip['manifest.json']));
    const diagnostics = JSON.parse(strFromU8(zip['diagnostics.json']));
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.entries.length, [75, 75, 10][i]);
    assert.ok(diagnostics.device.userAgent);
    assert.ok(diagnostics.events.some((e) => e.type === 'attempt' && e.outcome === 'detected' && e.resolution));
    for (const e of manifest.entries) {
      ids.add(e.entryId);
      for (const p of [e.photos.ean, e.photos.cover, ...e.photos.extra].filter(Boolean)) {
        assert.deepEqual([...zip[p].slice(0, 2)], [0xff, 0xd8], p);
        files++;
      }
    }
    if (i === 2) {
      const first = manifest.entries.find((e) => e.inventoryNumber === 123);
      if (first) assert.equal(first.note, 'Anleitung fehlt');
      console.log('  Diagnose-Beispiel:', JSON.stringify(diagnostics.events.filter((e) => e.type === 'attempt').slice(0, 3)));
    }
  }
  assert.equal(ids.size, 160);
  await shot('08-export');
  ok(`Export: 160 Einträge in 3 ZIPs, ${files} Fotos`);
  await tap('✕ Schließen');
  await count(160, 0);

  await tap('☰ Liste');
  await page.locator('.search').fill('123');
  await page.locator('.list .item').first().click();
  await page.locator('.thumbs figure').nth(2).waitFor();
  await page.waitForTimeout(400);
  await shot('09-detail');
  await tap('✕ Schließen');
  await tap('✕ Schließen');
  ok('Liste durchsuchen, Detailansicht');

  // Offline: Server aus und Netz weg
  await tap('Export ⇪');
  await until('.sheet-body', /offline bereit: ja/);
  await tap('✕ Schließen');
  await stopServer();
  await context.setOffline(true);
  await page.reload();
  await count(160, 0);
  await page.locator('.camera-message').waitFor({ state: 'hidden' });
  await show(inv('inv-500'));
  await step(2);
  await show(ean('4006381333931'));
  await step(3);
  ok('Start und Erfassung ohne Netz');

  // Update: darf nicht ungefragt neu laden
  await context.setOffline(false);
  swSuffix = '\n// neue Version';
  await startServer();
  await page.evaluate(() => (window.__marker = 1));
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await page.getByText('Update verfügbar').waitFor();
  await page.waitForTimeout(1000);
  assert.equal(await page.evaluate(() => window.__marker), 1);
  await shot('10-update');
  await Promise.all([page.waitForEvent('load'), tap('Jetzt aktualisieren')]);
  await step(3);
  await count(160, 0);
  assert.equal(await page.evaluate(() => window.__marker), undefined);
  ok('Update nur auf Tipp, Daten bleiben');

  assert.deepEqual(external, [], 'keine externen Anfragen');
  assert.deepEqual(problems, [], 'keine Konsolenfehler');
  ok('keine externen Anfragen, keine Konsolenfehler');
} catch (error) {
  await shot('fehler').catch(() => {});
  console.error(problems);
  throw error;
} finally {
  await browser.close();
  await stopServer().catch(() => {});
}

// Echter getUserMedia-Pfad mit Chromes Testkamera
{
  await startServer();
  const real = await chromium.launch({ channel: 'chrome', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const p = await real.newPage({ viewport: { width: 390, height: 780 } });
  await p.goto(URL_);
  await p.locator('.camera-message').waitFor({ state: 'hidden', timeout: 15000 });
  await p.waitForFunction(() => document.querySelector('video').videoWidth > 0);
  ok(`getUserMedia-Pfad: ${await p.evaluate(() => `${document.querySelector('video').videoWidth}x${document.querySelector('video').videoHeight}`)}`);
  await real.close();

  const denied = await chromium.launch({ channel: 'chrome', args: ['--deny-permission-prompts'] });
  const d = await denied.newPage({ viewport: { width: 390, height: 780 } });
  await d.goto(URL_);
  await d.getByText(/Kamera-Fehler|verweigert/).waitFor({ timeout: 15000 });
  await d.getByRole('button', { name: 'Ohne Nummer' }).click();
  const [chooser] = await Promise.all([d.waitForEvent('filechooser'), d.getByRole('button', { name: '📷 Nur Foto' }).click()]);
  await chooser.setFiles('public/icon-512.png');
  await d.waitForFunction(() => document.querySelector('header.top h1').textContent.startsWith('3'));
  await d.screenshot({ path: `${OUT}/11-ohne-kamera.png` });
  ok('Ohne Kamera: Foto über Dateiauswahl möglich');
  await denied.close();
  await stopServer();
}
