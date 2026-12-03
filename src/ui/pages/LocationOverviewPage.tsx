import { useMemo } from "react";
import type { Location } from "../../domain/types";
import { computeSessionProgress } from "../../domain/progress";
import { sessionLocations } from "../../domain/locations";
import { articlesWithoutLocation } from "../../domain/withoutLocation";
import { LocationCard } from "../components/LocationCard";
import { ProgressBar } from "../components/ProgressBar";
import { BigButton } from "../components/BigButton";
import {
  useArticles,
  useAssignments,
  useCountEntries,
  useLocationStatuses,
  useOffice,
  useSession,
} from "../hooks/useLiveData";
import { SESSION_TYPE_LABELS } from "../sessionTypeLabels";
import { EMPTY_LIST } from "../../shared/emptyList";

interface LocationOverviewPageProps {
  sessionId: string;
  onOpenLocation: (locationId: string) => void;
  /**
   * Naar het reviewscherm (spec v0.2 §1): altijd beschikbaar, ook als de
   * telling nog niet volledig is — het reviewscherm toont dan zelf de
   * waarschuwing en blokkeert enkel het effectieve afronden (§4).
   */
  onOpenReview: () => void;
  /** Naar de "Zonder locatie"-werklijst van deze sessie (v0.2.1 correctieronde §2). */
  onOpenWithoutLocation: () => void;
}

const STATUS_LABELS = {
  NOT_STARTED: "Nog niet gestart",
  IN_PROGRESS: "Bezig",
  COMPLETED: "Afgerond",
} as const;

export function LocationOverviewPage({
  sessionId,
  onOpenLocation,
  onOpenReview,
  onOpenWithoutLocation,
}: LocationOverviewPageProps) {
  const session = useSession(sessionId);
  const office = useOffice(session?.officeId);
  const entries = useCountEntries(sessionId);
  const locationStatuses = useLocationStatuses(sessionId) ?? EMPTY_LIST;
  const officeArticles = useArticles(session?.officeId) ?? EMPTY_LIST;
  const assignments = useAssignments(session?.officeId) ?? EMPTY_LIST;

  // Elk artikel heeft één vaste locatie: een rek toont enkel de artikels die er echt
  // horen (toegewezen in de sessiescope, of er al een telling voor hebben), niet het
  // totaal van de hele telling.
  const expectedCountByLocationId = useMemo(() => {
    const inScope = new Set(session?.articleIds ?? []);
    const sets = new Map<string, Set<string>>();
    const add = (locationId: string, articleId: string) => {
      const set = sets.get(locationId) ?? new Set<string>();
      set.add(articleId);
      sets.set(locationId, set);
    };
    for (const a of assignments) {
      if (a.active && inScope.has(a.articleId)) add(a.locationId, a.articleId);
    }
    for (const e of entries ?? []) {
      if (e.locationId !== null) add(e.locationId, e.articleId);
    }
    return new Map(Array.from(sets, ([locationId, set]) => [locationId, set.size] as const));
  }, [assignments, entries, session]);

  const progress = useMemo(() => {
    if (!session || !office) return null;
    return computeSessionProgress(session.articleIds, office.locations, entries ?? []);
  }, [session, office, entries]);

  // Data-integriteit-sprint §5: welke locaties hier verschijnen (en dus
  // afgerond moeten worden) volgt de bij sessiestart BEVROREN `session.
  // locationIds` (backward-compatible fallback naar de live actieve locaties
  // voor oudere sessies zonder die bevroren set — zie domain/locations.ts).
  // Een locatie die halverwege deze sessie inactief werd blijft dus zichtbaar
  // en verplicht; een pas nadien toegevoegde locatie verschijnt hier niet.
  const visibleLocations = useMemo(
    () => (session && office ? sessionLocations(session, office) : []),
    [session, office],
  );

  /**
   * "Zonder locatie" (v0.2.1 correctieronde §2), voor ELKE telling
   * (Maand/Kwartaal/Jaar/Vol). AANNAME (expliciet gevraagd om te
   * documenteren): de kaart wordt ALTIJD getoond, ook bij aantal 0 — dat
   * gedrag is voorspelbaarder dan een kaart die naargelang de tellingstoestand
   * verschijnt/verdwijnt (spec §2 slot: "kies één consistente aanpak").
   */
  const { withoutLocationCount, withoutLocationCounted } = useMemo(() => {
    if (!session) return { withoutLocationCount: 0, withoutLocationCounted: 0 };
    const without = articlesWithoutLocation(officeArticles, session, assignments);
    const countedIds = new Set(
      (entries ?? [])
        .filter((e) => e.locationId === null && e.resolution === "COUNTED" && e.counted)
        .map((e) => e.articleId),
    );
    return {
      withoutLocationCount: without.length,
      withoutLocationCounted: without.filter((a) => countedIds.has(a.id)).length,
    };
  }, [officeArticles, session, assignments, entries]);

  if (!session || !office || !progress) {
    return <p className="screen-subtitle">Bezig met laden...</p>;
  }

  const statusByLocationId = new Map(locationStatuses.map((s) => [s.locationId, s.status]));

  return (
    <div className="stack">
      <h1 className="screen-title">{SESSION_TYPE_LABELS[session.type] ?? session.type}</h1>
      <p className="screen-subtitle">{office.name}</p>
      <ProgressBar
        label="artikelen afgewerkt"
        done={progress.completedUniqueArticles}
        total={progress.totalUniqueArticles}
      />
      <div className="location-grid">
        {visibleLocations.map((location: Location) => {
          const locationProgress = progress.perLocation.find((p) => p.locationId === location.id);
          const counted = locationProgress?.countedEntries ?? 0;
          /**
           * Totaal = geteld/verwacht op dit rek: de artikels die aan dit rek zijn
           * toegewezen of er al een telling hebben. Zonder die: "Nog geen
           * artikels" (het rek blijft openbaar voor zoeken en tellen: de eerste
           * telling van een artikel legt zijn vaste locatie vast).
           */
          const expectedHere = expectedCountByLocationId.get(location.id) ?? 0;
          const total: number | null = expectedHere > 0 ? expectedHere : null;
          const explicitStatus = statusByLocationId.get(location.id);
          const statusKey =
            explicitStatus === "COMPLETED" ? "COMPLETED" : counted > 0 ? "IN_PROGRESS" : "NOT_STARTED";
          return (
            <LocationCard
              key={location.id}
              location={location}
              counted={counted}
              total={total}
              statusLabel={STATUS_LABELS[statusKey]}
              onOpen={() => onOpenLocation(location.id)}
            />
          );
        })}
        <button
          type="button"
          className="location-card location-card--without-location"
          onClick={onOpenWithoutLocation}
        >
          <span className="location-card__name">Zonder locatie</span>
          <span className="location-card__count">
            {withoutLocationCount} artikelen
            {withoutLocationCounted > 0 ? ` (${withoutLocationCounted} geteld)` : ""}
          </span>
        </button>
      </div>
      <BigButton variant="secondary" onClick={onOpenReview}>
        Controleren
      </BigButton>
    </div>
  );
}
