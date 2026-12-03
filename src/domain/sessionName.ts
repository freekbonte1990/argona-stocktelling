/**
 * Naam van een telling en naam van de teller (gebruikersgekozen labels).
 *
 * Beide velden zijn BEWUST optioneel op `CountSession`: tellingen van vóór
 * deze functie (en de uit de centrale historiek herbouwde `central-`-
 * sessies) kennen ze niet. Ontbrekend betekent "geen naam" en de UI valt dan
 * terug op het type + de periode (`sessionSnapshotName`), exact het oude gedrag.
 */

export const MAX_SESSION_NAME_LENGTH = 80;
export const MAX_COUNTER_NAME_LENGTH = 40;

const MONTHS_NL = [
  "januari",
  "februari",
  "maart",
  "april",
  "mei",
  "juni",
  "juli",
  "augustus",
  "september",
  "oktober",
  "november",
  "december",
];

/** Voorstel voor de naam van een nieuwe telling: "Stocktelling november 2026". */
export function suggestSessionName(date: Date = new Date()): string {
  return `Stocktelling ${MONTHS_NL[date.getMonth()]} ${date.getFullYear()}`;
}

function normalize(raw: string | null | undefined, maxLength: number): string {
  return (raw ?? "").replace(/\s+/g, " ").trim().slice(0, maxLength).trim();
}

/** Opgeschoonde telnaam: spaties samengevouwen en afgekapt. Leeg = geen naam. */
export function normalizeSessionName(raw: string | null | undefined): string {
  return normalize(raw, MAX_SESSION_NAME_LENGTH);
}

/** Opgeschoonde naam van de teller. Leeg = geen teller opgegeven. */
export function normalizeCounterName(raw: string | null | undefined): string {
  return normalize(raw, MAX_COUNTER_NAME_LENGTH);
}
