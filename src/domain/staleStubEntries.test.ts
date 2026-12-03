import { describe, expect, it } from "vitest";
import { staleStubEntryIds } from "./staleStubEntries";
import type { ArticleLocationAssignment, CountEntry } from "./types";

function entry(articleId: string, locationId: string | null, overrides: Partial<CountEntry> = {}): CountEntry {
  return {
    id: `s:${articleId}:${locationId ?? "none"}`,
    sessionId: "s",
    articleId,
    locationId,
    quantity: null,
    counted: false,
    countedAt: null,
    note: null,
    resolution: "COUNTED",
    ...overrides,
  };
}

function assignment(articleId: string, locationId: string, active = true): ArticleLocationAssignment {
  return { id: `o:${articleId}:${locationId}`, officeId: "o", articleId, locationId, active, lastSeenAt: "2026-01-01T00:00:00.000Z" };
}

describe("staleStubEntryIds", () => {
  it("geeft niet-getelde entries op locaties waar het artikel niet (meer) actief is toegewezen", () => {
    const entries = [entry("A", "loc-1"), entry("A", "loc-2"), entry("B", "loc-1")];
    const assignments = [assignment("A", "loc-1"), assignment("B", "loc-1", false)];
    expect(staleStubEntryIds(entries, assignments).sort()).toEqual(["s:A:loc-2", "s:B:loc-1"]);
  });

  it("laat geteld werk, tellingen zonder locatie en bevestigd-afwezig altijd staan", () => {
    const entries = [
      entry("A", "loc-2", { counted: true, quantity: 3, countedAt: "2026-01-01T00:00:00.000Z" }),
      entry("A", null, { counted: true, quantity: 2, countedAt: "2026-01-01T00:00:00.000Z" }),
      entry("B", null, { counted: true, quantity: 0, resolution: "CONFIRMED_ABSENT" }),
    ];
    expect(staleStubEntryIds(entries, [assignment("A", "loc-1")])).toEqual([]);
  });
});
