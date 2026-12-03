/** Prüft Länge (EAN-8/EAN-13) und Prüfziffer. */
export function isValidEan(code: string): boolean {
  if (!/^(\d{8}|\d{13})$/.test(code)) return false;
  let sum = 0;
  // Von rechts: die Ziffer neben der Prüfziffer zählt dreifach.
  for (let i = code.length - 2, weight = 3; i >= 0; i--, weight = 4 - weight) {
    sum += Number(code[i]) * weight;
  }
  return (10 - (sum % 10)) % 10 === Number(code[code.length - 1]);
}

/** Eingetippte Ziffern; 12-stellige UPC-A werden zur EAN-13 ergänzt. */
export function normalizeTypedEan(input: string): string | null {
  const code = input.length === 12 ? `0${input}` : input;
  return isValidEan(code) ? code : null;
}
