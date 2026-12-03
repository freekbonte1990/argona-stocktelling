import { useEffect, useMemo, useRef } from "react";
import { countSessionService } from "../../application/container";
import { staleStubEntryIds } from "../../domain/staleStubEntries";
import { useAssignments, useCountEntries, useSession } from "./useLiveData";

/**
 * Ruimt in een lopende telling de overbodige "nog te tellen"-regels op (een
 * artikel heeft één vaste locatie; regels voor andere locaties zijn restanten
 * van vroeger en maken de aantallen per rek onjuist). Zie
 * `CountSessionService#pruneStaleStubEntries`. Best effort en idempotent.
 */
export function useStaleStubCleanup(sessionId: string | undefined): void {
  const session = useSession(sessionId);
  const entries = useCountEntries(sessionId);
  const assignments = useAssignments(session?.officeId);
  const running = useRef(false);
  const needsCleanup = useMemo(
    () =>
      session?.status === "ACTIVE" && entries && assignments
        ? staleStubEntryIds(entries, assignments).length > 0
        : false,
    [session?.status, entries, assignments],
  );

  useEffect(() => {
    if (!sessionId || !needsCleanup || running.current) return;
    running.current = true;
    countSessionService
      .pruneStaleStubEntries(sessionId)
      .catch(() => {
        // Best effort: de volgende wijziging probeert het opnieuw.
      })
      .finally(() => {
        running.current = false;
      });
  }, [sessionId, needsCleanup, entries, assignments]);
}
