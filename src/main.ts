import { Store } from './data/db';
import { Camera } from './device/camera';
import { Decoder } from './device/decoder';
import { Diagnostics } from './device/diagnostics';
import { unlockAudio } from './device/feedback';
import { isIos, isStandalone, keepAwake, requestPersistence } from './device/system';
import { initUpdates } from './device/update';
import './styles.css';
import type { App } from './ui/app';
import { CaptureView, type CaptureElements } from './ui/capture';
import { button, h } from './ui/dom';
import { openExport } from './ui/exportSheet';
import { openList } from './ui/list';
import { initOverlays } from './ui/overlay';

const video = h('video');
const el: CaptureElements = {
  title: h('h1'),
  counter: h('small'),
  number: h('div', { className: 'number' }),
  hint: h('div', { className: 'scan-hint' }),
  controls: h('div', { className: 'controls' }),
  cameraMessage: h('div', { className: 'camera-message', hidden: true }),
  panel: h('main', { className: 'panel' }),
};
const banners = h('div', { className: 'banners' });
const overlays = h('div');
const sheet = (open: typeof openList | typeof openExport) => () => {
  app.diag.end('interrupted');
  const closed = () => void capture.refresh();
  if (open === openList) openList(app, capture, closed);
  else openExport(app, closed);
};

document.getElementById('app')!.append(
  h(
    'header',
    { className: 'top' },
    button('☰ Liste', () => sheet(openList)()),
    h('div', {}, el.title, el.counter),
    button('Export ⇪', () => sheet(openExport)()),
  ),
  banners,
  h(
    'div',
    { className: 'stage' },
    video,
    h('div', { className: 'guide' }),
    el.number,
    el.hint,
    el.controls,
    el.cameraMessage,
  ),
  el.panel,
  overlays,
);

let storageError: string | null = null;

function renderBanners(): void {
  const items: HTMLElement[] = [];
  if (storageError) {
    const dismiss = () => {
      storageError = null;
      renderBanners();
    };
    items.push(h('div', { className: 'banner bad' }, `⚠ Speicherfehler: ${storageError}`, button('OK', dismiss)));
  }
  if (app.updates.available) {
    items.push(
      h('div', { className: 'banner' }, 'Update verfügbar', button('Jetzt aktualisieren', () => app.updates.apply())),
    );
  }
  if (isIos() && !isStandalone()) {
    items.push(
      h('div', { className: 'banner warn' }, 'iPhone: erst „Teilen → Zum Home-Bildschirm“ und nur dort erfassen.'),
    );
  }
  banners.replaceChildren(...items);
}

const store = new Store();
const camera: Camera = new Camera(
  video,
  () => capture.renderCamera(),
  (what, error) => diag.problem(what, error),
);
function storageProblem(error: unknown): void {
  console.error(error);
  storageError = (error as Error)?.message ?? String(error);
  renderBanners();
}
const diag: Diagnostics = new Diagnostics(store, () => camera.resolution, storageProblem);
const app: App = {
  store,
  camera,
  diag,
  decoder: new Decoder((what, error) => diag.problem(what, error)),
  updates: initUpdates(
    () => renderBanners(),
    (what, error) => diag.problem(what, error),
  ),
  storageProblem,
};
const capture = new CaptureView(app, el);

initOverlays(overlays);
renderBanners();

addEventListener('error', (event) => diag.problem('window.onerror', event.error ?? event.message));
addEventListener('unhandledrejection', (event) => diag.problem('unhandledrejection', event.reason));
addEventListener(
  'pointerdown',
  () => {
    unlockAudio();
    void keepAwake();
  },
  { capture: true },
);

function resume(): void {
  void camera.start();
  void keepAwake();
  capture.syncAttempt();
}
function suspend(): void {
  diag.end('interrupted');
  camera.stop();
}
document.addEventListener('visibilitychange', () => (document.hidden ? suspend() : resume()));
addEventListener('pagehide', suspend);
addEventListener('pageshow', (event) => {
  if (event.persisted) resume();
});

async function start(): Promise<void> {
  // Nicht abwarten: manche Browser fragen hier nach und würden den Start blockieren.
  void requestPersistence();
  await capture.refresh();
  diag.log('app-start', {
    appVersion: __APP_VERSION__,
    userAgent: navigator.userAgent,
    standalone: isStandalone(),
  });
  if (!document.hidden) resume();
  capture.startScanning();
}

void start();
