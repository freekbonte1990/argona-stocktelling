import type { ArticleLocationAssignment } from "./types";

/**
 * Pure planningslogica voor het beheer van de vaste locatie van een artikel
 * (Artikels-overzicht, artikeldetail, tellen). Berekent enkel WELKE
 * `ArticleLocationAssignment`-rijen geschreven moeten worden; schrijft zelf
 * niets weg (zie application/services/LocationAssignmentService.ts).
 *
 * REGEL: elk artikel heeft precies ÉÉN vaste locatie, of geen ("Zonder
 * locatie" / onbekend). Een artikel kan dus niet langer op meerdere plaatsen
 * tegelijk liggen. Historische tellingen kunnen wel nog aantallen op meerdere
 * locaties hebben (dat zijn `CountEntry`'s, geen koppelingen) en blijven ongewijzigd.
 *
 * Veiligheid (spec §9): deze functies raken NOOIT `CountEntry`'s of
 * voorraadhoeveelheden — enkel `ArticleLocationAssignment`. Een koppeling
 * wordt nooit hard verwijderd, enkel `active` aan/uit gezet ("zacht
 * verwijderen", zie domain/locations.ts).
 */

function assignmentId(officeId: string, articleId: string, locationId: string): string {
  return `${officeId}:${articleId}:${locationId}`;
}

/**
 * "Locatie instellen": maakt `newLocationId` de ENIGE actieve locatie van elk
 * artikel in `articleIds`. Een andere actieve locatie van hetzelfde artikel
 * wordt gedeactiveerd (niet behouden); staat het artikel al enkel op de
 * nieuwe locatie, dan verandert er niets.
 */
export function planSetLocation(
  officeId: string,
  articleIds: string[],
  newLocationId: string,
  existingAssignments: ArticleLocationAssignment[],
  now: string,
): ArticleLocationAssignment[] {
  const plan: ArticleLocationAssignment[] = [];
  for (const articleId of new Set(articleIds)) {
    const currentActive = existingAssignments.filter((a) => a.articleId === articleId && a.active);
    let alreadyAtNewLocation = false;
    for (const assignment of currentActive) {
      if (assignment.locationId === newLocationId) {
        alreadyAtNewLocation = true;
        continue;
      }
      plan.push({ ...assignment, active: false, lastSeenAt: now });
    }
    if (!alreadyAtNewLocation) {
      const previous = existingAssignments.find(
        (a) => a.id === assignmentId(officeId, articleId, newLocationId),
      );
      plan.push({
        ...(previous ?? {}),
        id: assignmentId(officeId, articleId, newLocationId),
        officeId,
        articleId,
        locationId: newLocationId,
        active: true,
        lastSeenAt: now,
      });
    }
  }
  return plan;
}

/**
 * "Zet op onbekend": deactiveert elke actieve locatie van de artikelen in
 * `articleIds`, zodat ze terug in "Zonder locatie" staan.
 */
export function planClearLocations(
  articleIds: string[],
  existingAssignments: ArticleLocationAssignment[],
  now: string,
): ArticleLocationAssignment[] {
  const wanted = new Set(articleIds);
  return existingAssignments
    .filter((a) => a.active && wanted.has(a.articleId))
    .map((a) => ({ ...a, active: false, lastSeenAt: now }));
}

/** Artikel-IDs met méér dan één ACTIEVE locatie (niet toegestaan sinds de één-locatie-regel). */
export function articleIdsWithMultipleLocations(assignments: ArticleLocationAssignment[]): string[] {
  const activeCount = new Map<string, number>();
  for (const a of assignments) {
    if (a.active) activeCount.set(a.articleId, (activeCount.get(a.articleId) ?? 0) + 1);
  }
  return Array.from(activeCount.entries())
    .filter(([, count]) => count > 1)
    .map(([articleId]) => articleId);
}

/**
 * Herstelt de één-locatie-regel voor bestaande data (en voor data die van
 * buiten komt: centrale master, Excel-import, een ander toestel): elk artikel
 * met meerdere actieve locaties gaat terug naar "Zonder locatie" — er wordt
 * dus niet gegokt welke plek de juiste is. Idempotent: zonder overtreders is
 * het plan leeg.
 */
export function planNormalizeToSingleLocation(
  assignments: ArticleLocationAssignment[],
  now: string,
): { plan: ArticleLocationAssignment[]; articleIds: string[] } {
  const articleIds = articleIdsWithMultipleLocations(assignments);
  return { plan: planClearLocations(articleIds, assignments, now), articleIds };
}
