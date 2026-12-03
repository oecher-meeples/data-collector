import { button, h, row, type Child } from './dom';

let root: HTMLElement;
let onStackChange = () => {};

export function initOverlays(element: HTMLElement, changed: () => void): void {
  root = element;
  onStackChange = changed;
}

export const overlayOpen = (): boolean => root.childElementCount > 0;

function push(className: string, ...children: Child[]): { element: HTMLElement; close: () => void } {
  const element = h('div', { className: `overlay ${className}` }, ...children);
  root.append(element);
  onStackChange();
  return {
    element,
    close() {
      if (!element.isConnected) return;
      element.remove();
      onStackChange();
    },
  };
}

export interface Sheet {
  body: HTMLElement;
  close(): void;
}

export function openSheet(title: string, onClose: () => void = () => {}): Sheet {
  const body = h('div', { className: 'sheet-body' });
  const layer = push(
    'sheet',
    h('header', {}, h('h2', {}, title), button('✕ Schließen', () => close(), 'ghost')),
    body,
  );
  const close = () => {
    layer.close();
    onClose();
  };
  return { body, close };
}

export interface Choice<T> {
  label: string;
  value: T;
  className?: string;
}

export function dialog<T>(title: string, message: string, choices: Choice<T>[]): Promise<T> {
  return new Promise((resolve) => {
    const buttons = choices.map((choice) =>
      button(choice.label, () => {
        layer.close();
        resolve(choice.value);
      }, choice.className),
    );
    const layer = push(
      'dialog',
      h('div', { className: 'card' }, h('h2', {}, title), h('p', {}, message), ...buttons),
    );
  });
}

/** Doppelte Rückfrage; die Tasten tauschen die Plätze, damit ein Doppeltipp nichts löscht. */
export async function confirmTwice(title: string, message: string, action = 'Löschen'): Promise<boolean> {
  const yes: Choice<boolean> = { label: action, value: true, className: 'danger' };
  const no: Choice<boolean> = { label: 'Abbrechen', value: false };
  if (!(await dialog(title, message, [yes, no]))) return false;
  return dialog('Wirklich sicher?', `${message} Das kann nicht rückgängig gemacht werden.`, [
    no,
    { ...yes, label: `Endgültig ${action.toLowerCase()}` },
  ]);
}

export function keypad(title: string, check: (digits: string) => string | null): Promise<string | null> {
  return new Promise((resolve) => {
    let digits = '';
    const display = h('div', { className: 'display' });
    const hint = h('div', { className: 'hint' });
    const ok = button('OK', () => finish(digits), 'primary');
    const update = () => {
      display.textContent = digits || '–';
      const problem = digits ? check(digits) : '';
      hint.textContent = problem ?? '✓';
      ok.disabled = problem !== null;
    };
    const press = (key: string) => () => {
      digits = key === '⌫' ? digits.slice(0, -1) : (digits + key).slice(0, 13);
      update();
    };
    const keys = h(
      'div',
      { className: 'keys' },
      ...['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => button(k, press(k))),
      button('Abbrechen', () => finish(null), 'ghost'),
      button('0', press('0')),
      button('⌫', press('⌫')),
    );
    const layer = push('dialog keypad', h('div', { className: 'card' }, h('h2', {}, title), display, hint, keys, ok));
    const finish = (value: string | null) => {
      layer.close();
      resolve(value);
    };
    update();
  });
}

export function textPrompt(title: string, value: string, onInput: (text: string) => void): Promise<void> {
  return new Promise((resolve) => {
    const area = h('textarea', { value, maxLength: 500, rows: 4, placeholder: 'z. B. Anleitung fehlt' });
    area.addEventListener('input', () => onInput(area.value));
    const layer = push(
      'dialog top',
      h(
        'div',
        { className: 'card' },
        h('h2', {}, title),
        area,
        row(button('Fertig', () => {
          layer.close();
          resolve();
        }, 'primary')),
      ),
    );
    area.focus();
  });
}

export function showImage(url: string, actions: Choice<() => void>[]): void {
  const done = (then?: () => void) => () => {
    layer.close();
    URL.revokeObjectURL(url);
    then?.();
  };
  const layer = push(
    'dialog viewer',
    h('img', { src: url, alt: 'Foto' }),
    row(button('Schließen', done()), ...actions.map((a) => button(a.label, done(a.value), a.className))),
  );
}

export function toast(message: string, kind: 'ok' | 'bad' = 'ok'): void {
  document.querySelector('.toast')?.remove();
  const element = h('div', { className: `toast ${kind}`, role: 'status' }, message);
  document.body.append(element);
  setTimeout(() => element.remove(), kind === 'ok' ? 1800 : 4000);
}

const describeError = (error: unknown): string => {
  const e = error as Error;
  const full = e?.name === 'QuotaExceededError' ? ' Der Speicher ist voll: exportieren, dann exportierte Einträge löschen.' : '';
  return `${e?.name ?? 'Fehler'}: ${e?.message ?? String(error)}.${full}`;
};

/**
 * Führt einen Schreibvorgang aus und zeigt Fehler unübersehbar an.
 * Die Daten bleiben für „Erneut versuchen“ im Arbeitsspeicher.
 */
export async function guarded<T>(what: string, write: () => Promise<T>): Promise<{ value: T } | null> {
  for (;;) {
    try {
      return { value: await write() };
    } catch (error) {
      console.error(what, error);
      navigator.vibrate?.([300, 100, 300]);
      const retry = await dialog(`⚠ SPEICHERFEHLER: ${what}`, `NICHT gespeichert. ${describeError(error)}`, [
        { label: 'Erneut versuchen', value: true, className: 'primary' },
        { label: 'Abbrechen (Schritt verwerfen)', value: false, className: 'ghost' },
      ]);
      if (!retry) return null;
    }
  }
}
