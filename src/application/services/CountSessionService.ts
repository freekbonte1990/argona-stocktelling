import { isCentralSessionIn } from "../../domain/centralHistoryFile";
import { selectArticlesForNewCount } from "../../domain/countScope";
import { activeLocationsInOrder } from "../../domain/locations";
import {
  buildNextPreviousCounts,
  computeSessionReview,
  isSessionReadyToComplete,
} from "../../domain/review";
import type { SessionReviewSummary } from "../../domain/review";
import { recomputePreviousCountsAfterDeletion } from "../../domain/sessionDeletion";
import {
  buildHistoryEntriesFromSnapshot,
  buildSessionSnapshot,
  mergeHistoryEntries,
} from "../../domain/stockSnapshot";
import type { Article, CountEntry, CountSession, CountSessionType } from "../../domain/types";
import { staleStubEntryIds } from "../../domain/staleStubEntries";
import { generateSessionId } from "../../shared/ids";
import type { CountingRepository, FinalizedSessionResult } from "../ports/CountingRepository";
import { normalizeCounterName, normalizeSessionName } from "../../domain/sessionName";

export interface SessionScopePreview {
  sessionType: CountSessionType;
  articleCount: number;
}

/**
 * Bouwt de gebruikersgerichte foutmelding voor `SessionIncompleteError`
 * (spec v0.2.1 §6). Beide blokkerende voorwaarden krijgen een eigen,
 * duidelijke zin — locaties eerst, dan artikelen — zodat de gebruiker meteen
 * weet wat er nog moet gebeuren, bv.:
 *   "De telling kan nog niet worden afgerond. 2 locaties zijn nog niet
 *   afgerond: Rek 2, 2e magazijn."
 */
function buildSessionIncompleteMessage(
  notCountedArticles: number,
  incompleteLocationNames: string[],
): string {
  const parts: string[] = [];
  if (incompleteLocationNames.length > 0) {
    const n = incompleteLocationNames.length;
    parts.push(
      `${n} locatie${n === 1 ? "" : "s"} ${n === 1 ? "is" : "zijn"} nog niet afgerond: ${incompleteLocationNames.join(", ")}.`,
    );
  }
  if (notCountedArticles > 0) {
    parts.push(`${notCountedArticles} artikel(en) in scope zijn nog niet (volledig) geteld.`);
  }
  return `De telling kan nog niet worden afgerond. ${parts.join(" ")}`;
}

/**
 * Gegooid door `completeSession` wanneer nog niet aan beide afrondvoorwaarden
 * voldaan is (spec v0.2.1 §6): (1) alle actieve locaties expliciet afgerond,
 * en (2) alle artikelen in scope opgelost (volledig geteld of expliciet
 * bevestigd afwezig). De UI vangt dit op en toont de waarschuwing — er is
 * bewust geen "force"-optie: geen enkele aanroeper mag een sessie stilletjes
 * met open locaties of ontbrekende tellingen afronden.
 */
export class SessionIncompleteError extends Error {
  readonly notCountedArticles: number;
  /** Namen van de actieve locaties die nog niet afgerond zijn (kan leeg zijn). */
  readonly incompleteLocationNames: string[];

  constructor(notCountedArticles: number, incompleteLocationNames: string[] = []) {
    super(buildSessionIncompleteMessage(notCountedArticles, incompleteLocationNames));
    this.name = "SessionIncompleteError";
    this.notCountedArticles = notCountedArticles;
    this.incompleteLocationNames = incompleteLocationNames;
  }
}

/**
 * Gegooid door `startSession` wanneer er al een ACTIEVE sessie bestaat voor
 * dit kantoor (sessielogica-fix: "per kantoor mag maximaal één ACTIVE
 * CountSession bestaan"). Vervangt het oude, stilzwijgende gedrag waarbij
 * `startSession` gewoon de bestaande actieve sessie teruggaf — dat liet
 * "Nieuwe telling" een andere sessie hervatten zonder dat de gebruiker dat
 * doorhad, zeker wanneer het gekozen type niet overeenkwam met het actieve
 * type. De UI (HomePage) vangt dit op en toont een duidelijke keuzedialoog
 * i.p.v. stilletjes te hervatten of te crashen.
 */
export class ActiveSessionExistsError extends Error {
  readonly officeId: string;
  readonly activeSessionId: string;
  readonly activeSessionType: CountSessionType;
  readonly startedAt: string;

  constructor(activeSession: CountSession) {
    super(
      `Er loopt al een actieve telling (${activeSession.type}) voor kantoor ${activeSession.officeId}, ` +
        `gestart op ${activeSession.startedAt}. Rond of annuleer die eerst.`,
    );
    this.name = "ActiveSessionExistsError";
    this.officeId = activeSession.officeId;
    this.activeSessionId = activeSession.id;
    this.activeSessionType = activeSession.type;
    this.startedAt = activeSession.startedAt;
  }
}

/**
 * Gegooid door `completeSession`/`cancelSession` wanneer de sessie niet (meer)
 * ACTIVE is — een reeds afgeronde of geannuleerde sessie is definitief en mag
 * nooit alsnog afgerond/geannuleerd worden (dat zou het rollend archief of de
 * "één actieve sessie per kantoor"-regel kunnen ondermijnen).
 */
export class SessionNotActiveError extends Error {
  readonly sessionId: string;
  readonly actualStatus: string;

  constructor(sessionId: string, actualStatus: string) {
    super(`Sessie ${sessionId} heeft status ${actualStatus}, niet ACTIVE — deze actie is niet toegestaan.`);
    this.name = "SessionNotActiveError";
    this.sessionId = sessionId;
    this.actualStatus = actualStatus;
  }
}

/**
 * Gegooid door `deleteSession` wanneer de sessie niet (meer) COMPLETED is —
 * spec Sprint 3.3 §5: enkel afgeronde tellingen mogen verwijderd worden. Een
 * nog ACTIVE sessie hoort bij "Annuleren" (`cancelSession`), en een reeds
 * CANCELLED sessie heeft nooit meegeteld in HISTORIE/previousCount en is dus
 * niets om te "verwijderen" in deze zin.
 */
export class SessionNotDeletableError extends Error {
  readonly sessionId: string;
  readonly actualStatus: string;

  constructor(sessionId: string, actualStatus: string) {
    super(
      `Sessie ${sessionId} heeft status ${actualStatus} — enkel een afgeronde (COMPLETED) telling kan verwijderd worden.`,
    );
    this.name = "SessionNotDeletableError";
    this.sessionId = sessionId;
    this.actualStatus = actualStatus;
  }
}

/**
 * Gegooid door `deleteSession` voor een sessie die ook in de CENTRALE,
 * read-only historiek bestaat. Zo'n sessie zou bij de eerstvolgende
 * synchronisatie gewoon terugkeren ("verwarrend telkens opnieuw
 * verschijnen"), en correctie/verwijdering van centrale historiek hoort aan
 * de centrale bron te gebeuren (zie docs/CENTRAL_HISTORY.md). Service-laag-
 * controle, niet enkel een verborgen knop in de UI.
 */
export class CentralSessionDeletionNotAllowedError extends Error {
  readonly sessionId: string;

  constructor(sessionId: string) {
    super(
      `Sessie ${sessionId} komt uit de centrale historiek en kan hier niet verwijderd worden — ` +
        "correctie of verwijdering gebeurt aan de centrale bron.",
    );
    this.name = "CentralSessionDeletionNotAllowedError";
    this.sessionId = sessionId;
  }
}

/**
 * Bepaalt en start telsessies, en berekent/valideert de resultatenreview
 * die aan het afronden voorafgaat (spec v0.2 §1-4).
 */
/** Optionele gegevens die bij het starten van een telling worden meegegeven. */
export interface StartSessionDetails {
  /** Naam van de telling, bv. "Stocktelling eind november". */
  name?: string;
  /** Naam van de teller. */
  counterName?: string;
}

export class CountSessionService {
  private readonly repository: CountingRepository;

  constructor(repository: CountingRepository) {
    this.repository = repository;
  }

  /** Voor het "Nieuwe stocktelling"-scherm: toon meteen hoeveel artikelen elk type zou bevatten. */
  async previewScopes(officeId: string): Promise<SessionScopePreview[]> {
    const articles = await this.repository.getArticles(officeId);
    const types: CountSessionType[] = ["MONTHLY", "QUARTERLY", "YEARLY", "FULL"];
    return types.map((sessionType) => ({
      sessionType,
      articleCount: selectArticlesForNewCount(articles, sessionType).length,
    }));
  }

  async getActiveSession(officeId: string): Promise<CountSession | undefined> {
    return this.repository.getActiveSession(officeId);
  }

  /**
   * Start een nieuwe telling. Businessregel (sessielogica-fix): per kantoor
   * mag maximaal één ACTIVE sessie bestaan. Als er al één actief is, wordt er
   * NOOIT stilzwijgend een (andere) sessie teruggegeven — dat gooide voorheen
   * verwarrend een sessie van een ander type terug bij "Nieuwe telling". De
   * aanroeper (UI) moet expliciet eerst laten hervatten of annuleren.
   */
  async startSession(
    officeId: string,
    sessionType: CountSessionType,
    details?: StartSessionDetails,
  ): Promise<CountSession> {
    const existingActive = await this.repository.getActiveSession(officeId);
    if (existingActive) {
      throw new ActiveSessionExistsError(existingActive);
    }

    const articles = await this.repository.getArticles(officeId);
    const scopeArticles = selectArticlesForNewCount(articles, sessionType);
    const importMeta = await this.repository.getImportMeta(officeId);
    const office = await this.repository.getOffice(officeId);

    // Data-integriteit-sprint §5: bevries, net als `articleIds`, ook de op
    // dit moment actieve fysieke locaties van dit kantoor. Vanaf nu bepaalt
    // DEZE set (niet de later mogelijk gewijzigde `office.locations`) welke
    // locaties voor DEZE sessie afgerond moeten worden — zie
    // `domain/locations.ts#sessionLocations` / `domain/review.ts`.
    const locationIds = office ? activeLocationsInOrder(office).map((location) => location.id) : [];

    const session: CountSession = {
      id: generateSessionId(),
      officeId,
      type: sessionType,
      status: "ACTIVE",
      startedAt: new Date().toISOString(),
      completedAt: null,
      sourceFileName: importMeta?.sourceFileName ?? "",
      sourceBaseDate: office?.baseDate ?? null,
      articleIds: scopeArticles.map((article) => article.id),
      locationIds,
    };
    // Naam van de telling en van de teller: enkel gezet als ingevuld, zodat een
    // sessie zonder naam exact het oude (veld-loze) vorm houdt.
    const name = normalizeSessionName(details?.name);
    const counterName = normalizeCounterName(details?.counterName);
    if (name) session.name = name;
    if (counterName) session.counterName = counterName;

    await this.repository.createSession(session);
    await this.repository.saveCountEntries(
      await this.buildInitialEntries(session.id, officeId, scopeArticles),
    );

    return session;
  }

  /**
   * Berekent de volledige resultatenreview van een sessie (spec v0.2 §1-2):
   * totalen, per-artikel resultaten (incl. handmatige buiten-scope-
   * toevoegingen), filters. Puur een berekening op reeds bewaarde data —
   * schrijft niets.
   */
  async getReview(sessionId: string): Promise<SessionReviewSummary> {
    const session = await this.repository.getSession(sessionId);
    if (!session) {
      throw new Error(`Sessie ${sessionId} niet gevonden.`);
    }
    const [articles, entries, office, locationStatuses] = await Promise.all([
      this.repository.getArticles(session.officeId),
      this.repository.getCountEntries(sessionId),
      this.repository.getOffice(session.officeId),
      this.repository.getLocationSessionStatuses(sessionId),
    ]);
    if (!office) {
      throw new Error(`Kantoor ${session.officeId} niet gevonden.`);
    }
    return computeSessionReview(session, articles, office.locations, entries, locationStatuses);
  }

  /**
   * Rondt een sessie af. Standaard enkel toegestaan wanneer BEIDE
   * afrondvoorwaarden vervuld zijn (spec v0.2.1 §6): alle actieve locaties
   * zijn expliciet afgerond, én alle scope-artikelen zijn opgelost (volledig
   * geteld of expliciet bevestigd afwezig) — anders `SessionIncompleteError`.
   * Er is bewust geen "force"-parameter: als dat ooit nodig is, is dat een
   * nieuwe, expliciete beslissing voor een latere sprint.
   */
  async completeSession(sessionId: string): Promise<void> {
    const session = await this.repository.getSession(sessionId);
    if (!session) {
      throw new Error(`Sessie ${sessionId} niet gevonden.`);
    }
    // Sessielogica-fix: een reeds geannuleerde (of eerder al afgeronde)
    // sessie mag nooit alsnog "afgerond" worden — dat zou een CANCELLED
    // sessie via een achterpoortje toch nog een officiële telling maken
    // (nieuw tabblad/HISTORIE/previousCount), precies wat punt 7 verbiedt.
    if (session.status !== "ACTIVE") {
      throw new SessionNotActiveError(sessionId, session.status);
    }
    const review = await this.getReview(sessionId);
    if (!isSessionReadyToComplete(review)) {
      throw new SessionIncompleteError(
        review.notCountedArticles,
        review.incompleteActiveLocations.map((l) => l.name),
      );
    }
    await this.finalize(session);
  }

  /**
   * Aanvulling: "Afronden met openstaande artikels" — de uitzonderingsflow
   * naast de standaard, strikte `completeSession`. In tegenstelling tot die
   * laatste wordt hier NOOIT `isSessionReadyToComplete` gecontroleerd: noch
   * openstaande locaties, noch niet (volledig) getelde artikelen blokkeren
   * dit — de gebruiker heeft dat al expliciet bevestigd in de UI ("Afronden
   * en vorige voorraad overnemen"). De sessie wordt hierdoor een volwaardige
   * `COMPLETED` sessie (benoemd tellingtabblad, HISTORIE-regels,
   * `completedAt`) — er wordt hier bewust GEEN CountEntry, locatie of
   * ArticleLocationAssignment aangemaakt: dit roept enkel dezelfde gedeelde
   * `finalize` aan als de strikte `completeSession` hieronder, niets anders.
   * Het is aan `domain/stockSnapshot.ts#buildArticleSnapshot`
   * om, puur op basis van het reeds bestaande (mogelijk onvolledige)
   * reviewresultaat, elk niet-opgelost scope-artikel correct te markeren als
   * `"OVERGENOMEN - NIET GETELD"` i.p.v. (foutief) `GETELD` — die logica kent
   * geen enkel verschil tussen een strikte en een uitzonderlijke afronding,
   * ze leest gewoon af of er een reviewresultaat bestaat en of dat volledig
   * geteld is.
   */
  async completeSessionWithOutstandingArticles(sessionId: string): Promise<void> {
    const session = await this.repository.getSession(sessionId);
    if (!session) {
      throw new Error(`Sessie ${sessionId} niet gevonden.`);
    }
    if (session.status !== "ACTIVE") {
      throw new SessionNotActiveError(sessionId, session.status);
    }
    await this.finalize(session);
  }

  /**
   * Data-integriteit-sprint §3 (belangrijkste architecturale wijziging): DE
   * ENE, consistente finalisatie-operatie achter "Telling afronden" — of dat
   * nu via de strikte `completeSession` of via de uitzondering
   * `completeSessionWithOutstandingArticles` gebeurt, ze komen hier allebei
   * samen. Vroeger gebeurde dit (definitieve resultaten berekenen, de
   * volledige StockSnapshot bouwen, HISTORIE definitief wegschrijven,
   * `Article.previousCount` bijwerken) pas bij Excel-EXPORT
   * (`ExportService`) — met als gevolg dat een sessie die nooit
   * geëxporteerd werd, ook nooit haar `previousCount`/HISTORIE bijdroeg aan
   * een volgende sessie. Nu gebeurt dit ÉÉN keer, hier, meteen bij het
   * afronden zelf:
   *   1. de nog-ACTUELE (dus nog niet bijgewerkte) artikelstam/entries/
   *      locatiestatussen ophalen;
   *   2. de definitieve review + volledige StockSnapshot berekenen (puur,
   *      via domain/review.ts en domain/stockSnapshot.ts — exact dezelfde
   *      functies die ExportService voorheen zelf aanriep);
   *   3. de HISTORIE-regels van deze sessie afleiden en samenvoegen met de
   *      reeds bestaande HISTORIE-log;
   *   4. `Article.previousCount` bijwerken (enkel voor artikelen die deze
   *      sessie effectief volledig geteld/bevestigd werden —
   *      `buildNextPreviousCounts` liet OVERGENOMEN(-NIET-GETELD)-artikelen
   *      altijd al terecht ongemoeid);
   *   5. dit alles + de sessie zelf (status COMPLETED, `completedAt` nu) in
   *      ÉÉN Dexie-transactie wegschrijven (`repository.finalizeSession`) —
   *      faalt er iets, dan blijft de sessie gewoon ACTIVE, nooit een half
   *      bijgewerkte staat.
   *
   * Na deze aanroep is de sessie COMPLETED = onveranderlijk, en is
   * `ExportService` nog enkel een PURE serialisatie van het hier bevroren
   * resultaat (zie `repository.getFinalizedSessionResult`) — export mag
   * vanaf nu geen businessstatus meer wijzigen.
   */
  private async finalize(session: CountSession): Promise<void> {
    const [articles, entries, office, locationStatuses, existingHistory] = await Promise.all([
      this.repository.getArticles(session.officeId),
      this.repository.getCountEntries(session.id),
      this.repository.getOffice(session.officeId),
      this.repository.getLocationSessionStatuses(session.id),
      this.repository.getStockHistoryEntries(session.officeId),
    ]);
    if (!office) {
      throw new Error(`Kantoor ${session.officeId} niet gevonden.`);
    }

    const completedSession: CountSession = {
      ...session,
      status: "COMPLETED",
      completedAt: new Date().toISOString(),
    };

    const review = computeSessionReview(completedSession, articles, office.locations, entries, locationStatuses);
    const snapshot = buildSessionSnapshot(completedSession, articles, review);
    const newHistoryEntries = buildHistoryEntriesFromSnapshot(snapshot, office.locations);
    const mergedHistoryEntries = mergeHistoryEntries(existingHistory, newHistoryEntries);

    const nextPreviousCounts = buildNextPreviousCounts(articles, review.results);
    const updatedArticles = articles.map((article) => ({
      ...article,
      previousCount: nextPreviousCounts.get(article.id) ?? article.previousCount,
    }));

    await this.repository.finalizeSession({
      session: completedSession,
      updatedArticles,
      historyEntries: mergedHistoryEntries,
      review,
      snapshot,
    });
  }

  /**
   * Annuleert een lopende (ACTIVE) sessie — een bewuste, expliciete actie
   * (spec: "Telling annuleren?" bevestigingsdialoog gebeurt in de UI, niet
   * hier). Enkel een ACTIVE sessie mag geannuleerd worden: eenmaal
   * COMPLETED/CANCELLED is definitief. Reeds ingevoerde CountEntries blijven
   * gewoon bestaan (intern/audit — spec), maar de sessie zelf telt vanaf nu
   * nergens meer mee als officiële telling (zie articleHistory.ts,
   * ExportService.ts: die filteren expliciet op status === "COMPLETED").
   */
  /**
   * Ruimt in een LOPENDE telling de overbodige "nog te tellen"-regels op
   * (locaties waar het artikel niet meer toegewezen is, zie
   * `domain/staleStubEntries.ts`). Geeft het aantal verwijderde regels terug;
   * geteld werk blijft altijd staan. Idempotent; doet niets bij een
   * afgeronde of geannuleerde telling.
   */
  async pruneStaleStubEntries(sessionId: string): Promise<number> {
    const session = await this.repository.getSession(sessionId);
    if (!session || session.status !== "ACTIVE") return 0;
    const [entries, assignments] = await Promise.all([
      this.repository.getCountEntries(sessionId),
      this.repository.getArticleLocationAssignments(session.officeId),
    ]);
    const ids = staleStubEntryIds(entries, assignments);
    if (ids.length > 0) await this.repository.deleteCountEntries(ids);
    return ids.length;
  }

  async cancelSession(sessionId: string, reason?: string | null): Promise<void> {
    const session = await this.repository.getSession(sessionId);
    if (!session) {
      throw new Error(`Sessie ${sessionId} niet gevonden.`);
    }
    if (session.status !== "ACTIVE") {
      throw new SessionNotActiveError(sessionId, session.status);
    }
    await this.repository.cancelSession(sessionId, reason ?? null);
  }

  /**
   * Heractiveert een per ongeluk geannuleerde sessie: enkel CANCELLED -> ACTIVE, en enkel wanneer het
   * kantoor geen andere actieve sessie heeft ("één actieve sessie per kantoor"). De ingevoerde
   * CountEntries zijn bij annuleren nooit verwijderd, dus de telling is meteen volledig terug.
   */
  async reopenSession(sessionId: string): Promise<void> {
    const session = await this.repository.getSession(sessionId);
    if (!session) {
      throw new Error(`Sessie ${sessionId} niet gevonden.`);
    }
    if (session.status !== "CANCELLED") {
      throw new Error(`Sessie ${sessionId} heeft status ${session.status}; enkel een geannuleerde telling kan heractiveerd worden.`);
    }
    const active = await this.repository.getActiveSession(session.officeId);
    if (active) {
      throw new ActiveSessionExistsError(active);
    }
    await this.repository.reopenSession(sessionId);
  }

  /** Alle sessies van een kantoor, nieuwste eerst — voor het raadplegen van afgeronde tellingen. */
  async getSessionsForOffice(officeId: string): Promise<CountSession[]> {
    return this.repository.getSessionsForOffice(officeId);
  }

  /**
   * Sprint 3.3 §5: verwijdert een afgeronde (COMPLETED) telling, met
   * expliciete bevestiging in de UI vooraf (niet hier). Enkel COMPLETED mag
   * verwijderd worden — zie `SessionNotDeletableError`.
   *
   * Herberekent daarna, via de PURE `domain/sessionDeletion.ts#
   * recomputePreviousCountsAfterDeletion`, welke artikelen hun
   * `previousCount`-baseline moeten herstellen: de overblijvende afgeronde
   * sessies van dit kantoor (chronologisch, oudste eerst — enkel die met een
   * eigen bevroren `FinalizedSessionResult`) plus de te verwijderen sessie's
   * eigen bevroren snapshot zijn daarvoor voldoende, want elke sessie draagt
   * enkel bij aan `previousCount` via haar eigen bevroren `snapshot`
   * (dezelfde bron als `finalize()` hierboven gebruikt) — nooit via
   * `stockHistoryEntries` of enige andere afgeleide data.
   *
   * Een sessie van vóór data-integriteit-sprint §3 heeft nooit een
   * `FinalizedSessionResult` gehad (bekende, aanvaarde legacy-beperking) —
   * die wordt hier gewoon verwijderd zonder recompute, want er is dan ook
   * geen betrouwbare bevroren snapshot om een baseline uit af te leiden.
   *
   * Verwijdert NOOIT artikelen of andere mastergegevens — enkel hun
   * `previousCount` kan wijzigen (zie `CountingRepository#deleteSession`).
   */
  async deleteSession(sessionId: string): Promise<void> {
    const session = await this.repository.getSession(sessionId);
    if (!session) {
      throw new Error(`Sessie ${sessionId} niet gevonden.`);
    }
    if (session.status !== "COMPLETED") {
      throw new SessionNotDeletableError(sessionId, session.status);
    }
    const centralStatus = await this.repository.getCentralHistoryStatus(session.officeId);
    const officeSessions = await this.repository.getSessionsForOffice(session.officeId);
    const completedSiblings = officeSessions.filter((s) => s.status === "COMPLETED");
    if (isCentralSessionIn(centralStatus, session, completedSiblings)) {
      throw new CentralSessionDeletionNotAllowedError(sessionId);
    }

    const finalizedResult = await this.repository.getFinalizedSessionResult(sessionId);
    if (!finalizedResult) {
      await this.repository.deleteSession({
        officeId: session.officeId,
        sessionId,
        sessionName: "",
        updatedArticles: [],
      });
      return;
    }

    const [articles, allSessions] = await Promise.all([
      this.repository.getArticles(session.officeId),
      this.repository.getSessionsForOffice(session.officeId),
    ]);

    const otherCompletedSessions = allSessions.filter(
      (candidate) => candidate.id !== sessionId && candidate.status === "COMPLETED",
    );
    const otherResults = await Promise.all(
      otherCompletedSessions.map((candidate) => this.repository.getFinalizedSessionResult(candidate.id)),
    );
    const remainingSnapshotsChronological = otherCompletedSessions
      .map((candidate, index) => ({ session: candidate, result: otherResults[index] }))
      .filter(
        (entry): entry is { session: CountSession; result: FinalizedSessionResult } =>
          entry.result !== undefined,
      )
      .sort((a, b) =>
        (a.session.completedAt ?? a.session.startedAt).localeCompare(
          b.session.completedAt ?? b.session.startedAt,
        ),
      )
      .map((entry) => entry.result.snapshot);

    const updatedArticles = recomputePreviousCountsAfterDeletion(
      finalizedResult.snapshot,
      remainingSnapshotsChronological,
      articles,
    );

    // Draagt een overblijvende sessie dezelfde (bevroren) naam, dan horen de HISTORIE-regels
    // met die naam ook bij haar: die mogen niet mee gewist worden.
    const nameSharedWithRemaining = remainingSnapshotsChronological.some(
      (snapshot) => snapshot.sessionName === finalizedResult.snapshot.sessionName,
    );
    await this.repository.deleteSession({
      officeId: session.officeId,
      sessionId,
      sessionName: nameSharedWithRemaining ? "" : finalizedResult.snapshot.sessionName,
      updatedArticles,
    });
  }

  /**
   * Genereert stub-tellingen (nog niet geteld) voor elk artikel op elke
   * locatie waar het al eerder geleerd is (ArticleLocationAssignment).
   * Artikelen zonder gekende locatie krijgen nog geen entry: die ontstaat
   * pas zodra iemand ze effectief op een locatie telt (zie CountingService).
   */
  private async buildInitialEntries(
    sessionId: string,
    officeId: string,
    scopeArticles: Article[],
  ): Promise<CountEntry[]> {
    const [assignments, office] = await Promise.all([
      this.repository.getArticleLocationAssignments(officeId),
      this.repository.getOffice(officeId),
    ]);
    const activeLocationIds = new Set(
      (office?.locations ?? []).filter((l) => l.active).map((l) => l.id),
    );
    const activeAssignmentsByArticle = new Map<string, string[]>();
    for (const assignment of assignments) {
      // Enkel actieve koppelingen naar nog actieve locaties: een intussen
      // inactief gemaakte locatie krijgt geen nieuwe stub-tellingen meer.
      if (!assignment.active || !activeLocationIds.has(assignment.locationId)) continue;
      const list = activeAssignmentsByArticle.get(assignment.articleId);
      if (list) {
        list.push(assignment.locationId);
      } else {
        activeAssignmentsByArticle.set(assignment.articleId, [assignment.locationId]);
      }
    }

    const entries: CountEntry[] = [];
    for (const article of scopeArticles) {
      const locationIds = activeAssignmentsByArticle.get(article.id) ?? [];
      for (const locationId of locationIds) {
        entries.push({
          id: `${sessionId}:${article.id}:${locationId}`,
          sessionId,
          articleId: article.id,
          locationId,
          quantity: null,
          counted: false,
          countedAt: null,
          note: null,
          resolution: "COUNTED",
        });
      }
    }
    return entries;
  }
}
