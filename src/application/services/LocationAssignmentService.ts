import {
  planClearLocations,
  planNormalizeToSingleLocation,
  planSetLocation,
} from "../../domain/bulkLocationAssignment";
import type { CountingRepository } from "../ports/CountingRepository";

/**
 * Orchestreert het beheer van de vaste locatie van artikelen. Elk artikel heeft
 * precies één vaste locatie of geen ("Zonder locatie"). De eigenlijke
 * beslissingslogica staat puur en apart getest in
 * domain/bulkLocationAssignment.ts — deze service haalt enkel de huidige
 * koppelingen op en schrijft het berekende resultaat weg.
 *
 * Ook gebruikt voor de "snelle locatiebediening" per artikelrij: dat is
 * gewoon dezelfde actie met een array van één artikel-ID.
 */
export class LocationAssignmentService {
  private readonly repository: CountingRepository;

  constructor(repository: CountingRepository) {
    this.repository = repository;
  }

  /** Maakt `locationId` de enige vaste locatie van elk artikel (een eventuele andere locatie vervalt). */
  async setLocation(officeId: string, articleIds: string[], locationId: string): Promise<void> {
    if (articleIds.length === 0) return;
    const existing = await this.repository.getArticleLocationAssignments(officeId);
    const plan = planSetLocation(officeId, articleIds, locationId, existing, new Date().toISOString());
    if (plan.length === 0) return;
    await this.repository.saveArticleLocationAssignments(plan);
  }

  /** Zet de artikelen terug op "locatie onbekend" (geen vaste locatie). */
  async clearLocation(officeId: string, articleIds: string[]): Promise<void> {
    if (articleIds.length === 0) return;
    const existing = await this.repository.getArticleLocationAssignments(officeId);
    const plan = planClearLocations(articleIds, existing, new Date().toISOString());
    if (plan.length === 0) return;
    await this.repository.saveArticleLocationAssignments(plan);
  }

  /**
   * Herstelt de één-locatie-regel: artikelen met meerdere actieve locaties
   * gaan terug naar "locatie onbekend". Geeft het aantal aangepaste artikelen
   * terug (0 = niets te doen). Idempotent.
   */
  async normalizeToSingleLocation(officeId: string): Promise<number> {
    const existing = await this.repository.getArticleLocationAssignments(officeId);
    const { plan, articleIds } = planNormalizeToSingleLocation(existing, new Date().toISOString());
    if (plan.length === 0) return 0;
    await this.repository.saveArticleLocationAssignments(plan);
    return articleIds.length;
  }
}
