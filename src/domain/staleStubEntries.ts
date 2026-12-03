import type { ArticleLocationAssignment, CountEntry } from "./types";

/**
 * Bij de start van een telling krijgt elk artikel een lege ("nog te tellen")
 * entry per locatie waar het toen verwacht werd. Elk artikel heeft nu precies
 * één vaste locatie: een nog niet geteld entry op een locatie waar het artikel
 * (niet langer) actief is toegewezen, is dus overbodig — en blokkeert dat het
 * artikel als "volledig geteld" geldt. Dit geeft de id's van die overbodige
 * entries. Geteld werk (counted) en tellingen zonder locatie blijven altijd
 * staan.
 */
export function staleStubEntryIds(entries: CountEntry[], assignments: ArticleLocationAssignment[]): string[] {
  const active = new Set(
    assignments.filter((a) => a.active).map((a) => `${a.articleId}\u0000${a.locationId}`),
  );
  return entries
    .filter(
      (e) =>
        !e.counted &&
        e.resolution === "COUNTED" &&
        e.locationId !== null &&
        !active.has(`${e.articleId}\u0000${e.locationId}`),
    )
    .map((e) => e.id);
}
