import { useEffect, useMemo, useRef, useState } from "react";
import { locationAssignmentService } from "../../application/container";
import { articleIdsWithMultipleLocations } from "../../domain/bulkLocationAssignment";
import { useAssignments } from "./useLiveData";

/**
 * Houdt de één-locatie-regel overeind (elk artikel heeft precies één vaste
 * locatie of geen): zodra er voor `officeId` een artikel met meerdere ACTIEVE
 * locaties bestaat, gaat dat artikel terug naar "locatie onbekend". Dat vangt
 * bestaande data (geleerd tijdens vroegere tellingen) én data die van buiten
 * komt (centrale master, Excel-import, een toestel met een oudere versie).
 *
 * Geeft het aantal artikelen terug dat tijdens deze sessie is teruggezet
 * (voor een melding in de UI) en een functie om die melding te sluiten.
 */
export function useSingleLocationGuard(officeId: string | undefined): {
  resetCount: number;
  dismiss: () => void;
} {
  const assignments = useAssignments(officeId);
  const running = useRef(false);
  const [resetCount, setResetCount] = useState(0);
  const needsFix = useMemo(
    () => (assignments ? articleIdsWithMultipleLocations(assignments).length > 0 : false),
    [assignments],
  );

  useEffect(() => {
    if (!officeId || !needsFix || running.current) return;
    running.current = true;
    locationAssignmentService
      .normalizeToSingleLocation(officeId)
      .then((count) => {
        if (count > 0) setResetCount((previous) => previous + count);
      })
      .catch(() => {
        // Best effort: bij een fout probeert de volgende wijziging het opnieuw.
      })
      .finally(() => {
        running.current = false;
      });
  }, [officeId, needsFix, assignments]);

  return { resetCount, dismiss: () => setResetCount(0) };
}
