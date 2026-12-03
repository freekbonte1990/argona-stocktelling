import { useState } from "react";
import type { CountEntry } from "../../domain/types";
import { QuantityStepper } from "./QuantityStepper";

interface UnlocatedCountInputProps {
  /** Bestaande telling zonder locatie voor dit artikel in deze sessie (indien al geteld). */
  entry: CountEntry | undefined;
  /** Sessie niet meer ACTIVE: enkel tonen, niet meer aanpassen. */
  readOnly: boolean;
  onSave: (quantity: number) => Promise<void>;
}

/**
 * Tel-invoer per artikel op "Zonder locatie": het aantal wordt bewaard zonder
 * het artikel aan een rek te koppelen (het blijft "zonder locatie").
 */
export function UnlocatedCountInput({ entry, readOnly, onSave }: UnlocatedCountInputProps) {
  const savedQuantity = entry?.counted ? entry.quantity : null;
  const [draft, setDraft] = useState<number | null>(savedQuantity);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (readOnly) {
    return savedQuantity === null ? null : (
      <div className="filter-row">
        <span className="review-row__badge">Geteld: {savedQuantity}</span>
      </div>
    );
  }

  const unchanged = draft === savedQuantity;

  async function handleSave() {
    if (draft === null) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(draft);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Opslaan is mislukt.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="filter-row" style={{ alignItems: "center" }}>
        <QuantityStepper value={draft} onChange={setDraft} onEnter={() => void handleSave()} />
        <button type="button" className="chip" disabled={draft === null || unchanged || saving} onClick={() => void handleSave()}>
          {savedQuantity === null ? "Geteld" : "Bijwerken"}
        </button>
        {savedQuantity !== null && unchanged && <span className="review-row__badge">Geteld: {savedQuantity}</span>}
      </div>
      {error && (
        <div className="warning-banner" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
