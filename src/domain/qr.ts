export type QrResult =
  | { ok: true; raw: string; inventoryNumber: number }
  | { ok: false; raw: string; reason: string };

const BASE = /^https?:\/\/short\.oecher-meeples\.org\/id\/([^/?#]+)\/?$/i;
const OTHER_KINDS: Record<string, string> = { box: 'Kisten-Code', shelf: 'Regal-Code' };

export function parseInventoryNumber(digits: string): number | null {
  if (!/^\d{1,12}$/.test(digits)) return null;
  const value = Number(digits);
  return value > 0 ? value : null;
}

export function parseQr(raw: string): QrResult {
  const id = BASE.exec(raw.trim())?.[1];
  if (id === undefined) return { ok: false, raw, reason: 'Unbekannter Code' };

  const match = /^([a-z]+)-(.+)$/i.exec(id);
  const kind = match?.[1]?.toLowerCase() ?? '';
  if (kind === 'inv') {
    const inventoryNumber = parseInventoryNumber(match![2]!);
    if (inventoryNumber !== null) return { ok: true, raw, inventoryNumber };
    return { ok: false, raw, reason: `Ungültige Inventarnummer (${id})` };
  }
  return { ok: false, raw, reason: `${OTHER_KINDS[kind] ?? 'Anderer Code'} (${id})` };
}
