export interface Updates {
  available: boolean;
  offlineReady: boolean;
  apply(): void;
  check(): Promise<void>;
}

/** Eine neue Version wartet, bis ausdrücklich „Aktualisieren“ getippt wird. */
export function initUpdates(onChange: () => void, onProblem: (what: string, error: unknown) => void): Updates {
  let registration: ServiceWorkerRegistration | null = null;
  let requested = false;
  const updates: Updates = {
    available: false,
    offlineReady: false,
    apply() {
      requested = true;
      if (registration?.waiting) registration.waiting.postMessage('skip-waiting');
      else location.reload();
    },
    async check() {
      await registration?.update().catch(() => {});
    },
  };
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return updates;

  const sw = navigator.serviceWorker;
  sw.addEventListener('controllerchange', () => {
    if (requested) location.reload();
  });
  void sw.ready.then(() => {
    updates.offlineReady = true;
    onChange();
  });
  sw.register('./sw.js', { updateViaCache: 'none' })
    .then((reg) => {
      registration = reg;
      const found = () => {
        if (reg.waiting && sw.controller) {
          updates.available = true;
          onChange();
        }
      };
      const track = () => reg.installing?.addEventListener('statechange', found);
      reg.addEventListener('updatefound', track);
      track();
      found();
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) void updates.check();
      });
    })
    .catch((error) => onProblem('serviceWorker', error));
  return updates;
}
