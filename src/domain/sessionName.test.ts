import { describe, expect, it } from "vitest";
import {
  MAX_COUNTER_NAME_LENGTH,
  MAX_SESSION_NAME_LENGTH,
  normalizeCounterName,
  normalizeSessionName,
  suggestSessionName,
} from "./sessionName";

describe("sessionName", () => {
  it("stelt 'Stocktelling <maand> <jaar>' voor in het Nederlands", () => {
    expect(suggestSessionName(new Date(2026, 10, 28))).toBe("Stocktelling november 2026");
    expect(suggestSessionName(new Date(2027, 0, 2))).toBe("Stocktelling januari 2027");
    expect(suggestSessionName(new Date(2026, 11, 31))).toBe("Stocktelling december 2026");
  });

  it("schoont namen op: trim en dubbele spaties", () => {
    expect(normalizeSessionName("  Eind   november  ")).toBe("Eind november");
    expect(normalizeCounterName("  Freek ")).toBe("Freek");
  });

  it("leeg, spaties of null/undefined geven een lege tekst", () => {
    expect(normalizeSessionName("")).toBe("");
    expect(normalizeSessionName("   ")).toBe("");
    expect(normalizeSessionName(null)).toBe("");
    expect(normalizeCounterName(undefined)).toBe("");
  });

  it("kapt te lange namen af", () => {
    expect(normalizeSessionName("a".repeat(500))).toHaveLength(MAX_SESSION_NAME_LENGTH);
    expect(normalizeCounterName("b".repeat(500))).toHaveLength(MAX_COUNTER_NAME_LENGTH);
  });
});
