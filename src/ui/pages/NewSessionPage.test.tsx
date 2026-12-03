// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NewSessionPage } from "./NewSessionPage";
import { db } from "../../adapters/storage/db";
import { countingRepository, countSessionService } from "../../application/container";
import { suggestSessionName } from "../../domain/sessionName";
import type { Article, Office } from "../../domain/types";

const office: Office = {
  id: "office-1",
  name: "Lokeren",
  baseDate: null,
  locations: [{ id: "office-1:loc-1", officeId: "office-1", number: 1, name: "Rek 1", active: true }],
};

const article: Article = {
  id: "office-1:A1",
  officeId: "office-1",
  articleNumber: "A1",
  officialArticleNumber: null,
  idType: null,
  description: "Omschrijving",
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

beforeEach(async () => {
  for (const table of [db.offices, db.articles, db.sessions, db.countEntries, db.assignments, db.appState, db.productCategories]) {
    await table.clear();
  }
  await countingRepository.saveOffice(office);
  await countingRepository.saveArticles([article]);
});

describe("NewSessionPage — naam van de telling en van de teller", () => {
  it("vult de naam van de telling vooraf in met het voorstel en laat de tellernaam leeg", async () => {
    render(<NewSessionPage officeId="office-1" onStarted={() => {}} />);
    expect(screen.getByLabelText("Naam van de telling")).toHaveValue(suggestSessionName());
    expect(screen.getByLabelText("Naam van de teller")).toHaveValue("");
  });

  it("start de telling met de ingevulde naam en teller", async () => {
    const user = userEvent.setup();
    const onStarted = vi.fn();
    render(<NewSessionPage officeId="office-1" onStarted={onStarted} />);

    const nameField = screen.getByLabelText("Naam van de telling");
    await user.clear(nameField);
    await user.type(nameField, "Stocktelling eind november");
    await user.type(screen.getByLabelText("Naam van de teller"), "Freek");
    await user.click(await screen.findByRole("button", { name: /^Maand/ }));

    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    const session = await countSessionService.getActiveSession("office-1");
    expect(session?.name).toBe("Stocktelling eind november");
    expect(session?.counterName).toBe("Freek");
    expect(onStarted).toHaveBeenCalledWith(session?.id);
  });

  it("blokkeert het starten zolang de naam van de telling leeg is en toont een melding", async () => {
    const user = userEvent.setup();
    const onStarted = vi.fn();
    render(<NewSessionPage officeId="office-1" onStarted={onStarted} />);

    await user.type(screen.getByLabelText("Naam van de teller"), "Freek");
    await user.clear(screen.getByLabelText("Naam van de telling"));
    expect(screen.getByRole("alert")).toHaveTextContent("Vul een naam voor de telling in om te starten.");
    for (const button of screen.getAllByRole("button")) {
      expect(button).toBeDisabled();
    }
    expect(await countSessionService.getActiveSession("office-1")).toBeUndefined();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("de naam van de teller is verplicht: zonder tellernaam kan niet gestart worden", async () => {
    const user = userEvent.setup();
    const onStarted = vi.fn();
    render(<NewSessionPage officeId="office-1" onStarted={onStarted} />);

    // de telnaam is vooraf ingevuld, de tellernaam niet
    expect(screen.getByRole("alert")).toHaveTextContent("Vul de naam van de teller in om te starten.");
    for (const button of screen.getAllByRole("button")) {
      expect(button).toBeDisabled();
    }

    // enkel spaties tellen niet mee
    await user.type(screen.getByLabelText("Naam van de teller"), "   ");
    for (const button of screen.getAllByRole("button")) {
      expect(button).toBeDisabled();
    }
    expect(await countSessionService.getActiveSession("office-1")).toBeUndefined();
    expect(onStarted).not.toHaveBeenCalled();

    // met een tellernaam kan het wel
    await user.type(screen.getByLabelText("Naam van de teller"), "Freek");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /^Maand/ }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    const session = await countSessionService.getActiveSession("office-1");
    expect(session?.name).toBe(suggestSessionName());
    expect(session?.counterName).toBe("Freek");
  });
});
