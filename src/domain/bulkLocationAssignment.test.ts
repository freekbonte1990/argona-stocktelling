import { describe, expect, it } from "vitest";
import {
  articleIdsWithMultipleLocations,
  planClearLocations,
  planNormalizeToSingleLocation,
  planSetLocation,
} from "./bulkLocationAssignment";
import type { ArticleLocationAssignment } from "./types";

const OFFICE = "office-1";
const NOW = "2026-09-18T10:00:00.000Z";

function makeAssignment(overrides: Partial<ArticleLocationAssignment>): ArticleLocationAssignment {
  const articleId = overrides.articleId ?? "art";
  const locationId = overrides.locationId ?? "loc";
  return {
    id: `${OFFICE}:${articleId}:${locationId}`,
    officeId: OFFICE,
    articleId,
    locationId,
    active: true,
    lastSeenAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("planSetLocation (één vaste locatie per artikel)", () => {
  it("plant een actieve assignment voor elk geselecteerd artikel zonder bestaande locatie", () => {
    const plan = planSetLocation(OFFICE, ["A1", "A2"], "loc-1", [], NOW);
    expect(plan).toHaveLength(2);
    expect(plan.every((a) => a.active && a.locationId === "loc-1" && a.lastSeenAt === NOW)).toBe(true);
    expect(plan.map((a) => a.articleId).sort()).toEqual(["A1", "A2"]);
    expect(plan[0].id).toBe(`${OFFICE}:A1:loc-1`);
  });

  it("dedupliceert artikel-ID's", () => {
    expect(planSetLocation(OFFICE, ["A1", "A1"], "loc-1", [], NOW)).toHaveLength(1);
  });

  it("deactiveert elke andere actieve locatie van het artikel en activeert de nieuwe", () => {
    const existing = [
      makeAssignment({ articleId: "A1", locationId: "loc-1" }),
      makeAssignment({ articleId: "A1", locationId: "loc-2" }),
    ];
    const plan = planSetLocation(OFFICE, ["A1"], "loc-3", existing, NOW);
    const byLoc = new Map(plan.map((a) => [a.locationId, a]));
    expect(byLoc.get("loc-1")?.active).toBe(false);
    expect(byLoc.get("loc-2")?.active).toBe(false);
    expect(byLoc.get("loc-3")?.active).toBe(true);
  });

  it("doet niets wanneer het artikel al enkel op die locatie staat", () => {
    const existing = [makeAssignment({ articleId: "A1", locationId: "loc-1" })];
    expect(planSetLocation(OFFICE, ["A1"], "loc-1", existing, NOW)).toEqual([]);
  });

  it("deactiveert een tweede actieve locatie ook wanneer het artikel al op de gekozen locatie staat", () => {
    const existing = [
      makeAssignment({ articleId: "A1", locationId: "loc-1" }),
      makeAssignment({ articleId: "A1", locationId: "loc-2" }),
    ];
    const plan = planSetLocation(OFFICE, ["A1"], "loc-1", existing, NOW);
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ locationId: "loc-2", active: false });
  });

  it("heractiveert een eerder gedeactiveerde koppeling op dezelfde id", () => {
    const existing = [makeAssignment({ articleId: "A1", locationId: "loc-1", active: false })];
    const plan = planSetLocation(OFFICE, ["A1"], "loc-1", existing, NOW);
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ id: `${OFFICE}:A1:loc-1`, active: true, lastSeenAt: NOW });
  });

  it("raakt andere artikelen niet", () => {
    const existing = [makeAssignment({ articleId: "A2", locationId: "loc-1" })];
    const plan = planSetLocation(OFFICE, ["A1"], "loc-2", existing, NOW);
    expect(plan.every((a) => a.articleId === "A1")).toBe(true);
  });
});

describe("planClearLocations (zet op onbekend)", () => {
  it("deactiveert alle actieve locaties van de gekozen artikelen", () => {
    const existing = [
      makeAssignment({ articleId: "A1", locationId: "loc-1" }),
      makeAssignment({ articleId: "A1", locationId: "loc-2" }),
      makeAssignment({ articleId: "A2", locationId: "loc-1" }),
    ];
    const plan = planClearLocations(["A1"], existing, NOW);
    expect(plan).toHaveLength(2);
    expect(plan.every((a) => a.articleId === "A1" && !a.active && a.lastSeenAt === NOW)).toBe(true);
  });

  it("slaat al inactieve koppelingen en artikelen zonder locatie over", () => {
    const existing = [makeAssignment({ articleId: "A1", locationId: "loc-1", active: false })];
    expect(planClearLocations(["A1", "A9"], existing, NOW)).toEqual([]);
  });
});

describe("één-locatie-regel voor bestaande data", () => {
  const existing = [
    makeAssignment({ articleId: "A1", locationId: "loc-1" }),
    makeAssignment({ articleId: "A1", locationId: "loc-2" }),
    makeAssignment({ articleId: "A2", locationId: "loc-1" }),
    makeAssignment({ articleId: "A3", locationId: "loc-1" }),
    makeAssignment({ articleId: "A3", locationId: "loc-2", active: false }),
  ];

  it("vindt enkel artikelen met méér dan één ACTIEVE locatie", () => {
    expect(articleIdsWithMultipleLocations(existing)).toEqual(["A1"]);
  });

  it("zet die artikelen volledig terug op onbekend en raakt de rest niet", () => {
    const { plan, articleIds } = planNormalizeToSingleLocation(existing, NOW);
    expect(articleIds).toEqual(["A1"]);
    expect(plan).toHaveLength(2);
    expect(plan.every((a) => a.articleId === "A1" && !a.active)).toBe(true);
  });

  it("is idempotent: na het toepassen is er niets meer te doen", () => {
    const { plan } = planNormalizeToSingleLocation(existing, NOW);
    const applied = existing.map((a) => plan.find((p) => p.id === a.id) ?? a);
    expect(planNormalizeToSingleLocation(applied, NOW).plan).toEqual([]);
  });
});
