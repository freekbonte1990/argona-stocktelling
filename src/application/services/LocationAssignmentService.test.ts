import { beforeEach, describe, expect, it } from "vitest";
import { CountSessionService } from "./CountSessionService";
import { CountingService } from "./CountingService";
import { LocationAssignmentService } from "./LocationAssignmentService";
import { InMemoryCountingRepository } from "./InMemoryCountingRepository";
import type { Article, CountSession, Office } from "../../domain/types";

/**
 * v0.2.1 bulk locatiebeheer §7-10 (nu met één vaste locatie per artikel): dit dekt de orchestratielaag
 * (repository lezen/schrijven) rond de pure planning in
 * domain/bulkLocationAssignment.test.ts, en vooral de veiligheidseis van
 * spec §9: bulk locatiebeheer mag NOOIT CountEntry's, afgeronde tellingen
 * of voorraadhoeveelheden wijzigen.
 */

function makeArticle(articleNumber: string): Article {
  return {
    id: `office-1:${articleNumber}`,
    officeId: "office-1",
    articleNumber,
    officialArticleNumber: null,
    idType: null,
    description: `Artikel ${articleNumber}`,
    productGroup: "GROEP",
    supplier: null,
    unit: "stuk",
    costPrice: 1,
    rawCountPeriod: "MAAND",
    countPeriod: "MONTHLY",
    rawStatus: "ACTIEF",
    status: "ACTIVE",
    previousCount: 0,
    sourceRow: 1,
  };
}

const office: Office = {
  id: "office-1",
  name: "Antwerpen",
  baseDate: null,
  locations: [1, 2, 3].map((n) => ({
    id: `office-1:loc-${n}`,
    officeId: "office-1",
    number: n,
    name: `Locatie ${n}`,
    active: true,
  })),
};

describe("LocationAssignmentService", () => {
  let repository: InMemoryCountingRepository;
  let locationAssignmentService: LocationAssignmentService;
  let countingService: CountingService;
  let session: CountSession;

  beforeEach(async () => {
    repository = new InMemoryCountingRepository();
    locationAssignmentService = new LocationAssignmentService(repository);
    countingService = new CountingService(repository);
    const sessionService = new CountSessionService(repository);
    await repository.saveOffice(office);
    await repository.saveArticles([makeArticle("A1"), makeArticle("A2"), makeArticle("A3")]);
    session = await sessionService.startSession("office-1", "MONTHLY");
  });

  async function activeLocationIds(articleId: string): Promise<string[]> {
    const assignments = await repository.getArticleLocationAssignments("office-1");
    return assignments
      .filter((a) => a.articleId === articleId && a.active)
      .map((a) => a.locationId)
      .sort();
  }

  it("setLocation koppelt de locatie aan elk geselecteerd artikel", async () => {
    await locationAssignmentService.setLocation("office-1", ["office-1:A1", "office-1:A2"], "office-1:loc-1");

    expect(await activeLocationIds("office-1:A1")).toEqual(["office-1:loc-1"]);
    expect(await activeLocationIds("office-1:A2")).toEqual(["office-1:loc-1"]);
    expect(await activeLocationIds("office-1:A3")).toEqual([]);
  });

  it("een artikel heeft altijd maar één locatie: een tweede locatie instellen vervangt de eerste", async () => {
    await locationAssignmentService.setLocation("office-1", ["office-1:A1"], "office-1:loc-1");
    await locationAssignmentService.setLocation("office-1", ["office-1:A1"], "office-1:loc-2");

    expect(await activeLocationIds("office-1:A1")).toEqual(["office-1:loc-2"]);
    // de oude koppeling blijft als inactief record bestaan (zacht verwijderen)
    const old = (await repository.getArticleLocationAssignments("office-1")).find(
      (a) => a.id === "office-1:office-1:A1:office-1:loc-1",
    );
    expect(old?.active).toBe(false);
  });

  it("dezelfde locatie opnieuw instellen laat het artikel actief op die ene locatie", async () => {
    await locationAssignmentService.setLocation("office-1", ["office-1:A1"], "office-1:loc-1");
    await locationAssignmentService.setLocation("office-1", ["office-1:A1"], "office-1:loc-1");
    expect(await activeLocationIds("office-1:A1")).toEqual(["office-1:loc-1"]);
  });

  it("clearLocation zet de artikelen terug op onbekend en laat andere artikelen met rust", async () => {
    await locationAssignmentService.setLocation(
      "office-1",
      ["office-1:A1", "office-1:A2", "office-1:A3"],
      "office-1:loc-1",
    );

    await locationAssignmentService.clearLocation("office-1", ["office-1:A1", "office-1:A2"]);

    expect(await activeLocationIds("office-1:A1")).toEqual([]);
    expect(await activeLocationIds("office-1:A2")).toEqual([]);
    expect(await activeLocationIds("office-1:A3")).toEqual(["office-1:loc-1"]);
  });

  it("alle artikelen terug naar onbekend (alles geselecteerd)", async () => {
    const all = ["office-1:A1", "office-1:A2", "office-1:A3"];
    await locationAssignmentService.setLocation("office-1", all, "office-1:loc-2");
    await locationAssignmentService.clearLocation("office-1", all);
    for (const id of all) expect(await activeLocationIds(id)).toEqual([]);
  });

  it("normalizeToSingleLocation zet artikelen met meerdere actieve locaties terug op onbekend en laat de rest staan", async () => {
    const now = "2026-12-03T10:00:00.000Z";
    const assignment = (articleId: string, locationId: string) => ({
      id: `office-1:${articleId}:${locationId}`,
      officeId: "office-1",
      articleId,
      locationId,
      active: true,
      lastSeenAt: now,
    });
    await repository.saveArticleLocationAssignments([
      assignment("office-1:A1", "office-1:loc-1"),
      assignment("office-1:A1", "office-1:loc-2"), // overtreder
      assignment("office-1:A2", "office-1:loc-3"), // correct
    ]);

    expect(await locationAssignmentService.normalizeToSingleLocation("office-1")).toBe(1);

    expect(await activeLocationIds("office-1:A1")).toEqual([]);
    expect(await activeLocationIds("office-1:A2")).toEqual(["office-1:loc-3"]);
    // idempotent: een tweede keer is er niets meer te doen
    expect(await locationAssignmentService.normalizeToSingleLocation("office-1")).toBe(0);
  });

  it("locatiebeheer (instellen/onbekend/normaliseren) wijzigt nooit bestaande CountEntry's (spec §9)", async () => {
    const entry = await countingService.recordCount({
      session,
      articleId: "office-1:A1",
      locationId: "office-1:loc-1",
      quantity: 7,
    });

    await locationAssignmentService.setLocation("office-1", ["office-1:A1"], "office-1:loc-3");
    await locationAssignmentService.clearLocation("office-1", ["office-1:A1"]);
    await locationAssignmentService.normalizeToSingleLocation("office-1");

    const entries = await repository.getCountEntries(session.id);
    const stillThere = entries.find((e) => e.id === entry.id);
    expect(stillThere).toEqual(entry);
    expect(stillThere?.quantity).toBe(7);
    expect(stillThere?.locationId).toBe("office-1:loc-1");
  });
});
