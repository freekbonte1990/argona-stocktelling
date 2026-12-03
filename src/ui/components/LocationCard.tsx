import type { Location } from "../../domain/types";

interface LocationCardProps {
  location: Location;
  counted: number;
  /** Aantal artikels dat hier hoort; `null` = nog geen artikels aan deze locatie toegewezen. */
  total: number | null;
  onOpen: (location: Location) => void;
  /** Statuslabel (spec v0.2.1 §4): "Nog niet gestart" / "Bezig" / "Afgerond". */
  statusLabel?: string;
}

export function LocationCard({ location, counted, total, onOpen, statusLabel }: LocationCardProps) {
  const done = total !== null && total > 0 && counted >= total;
  return (
    <button className="location-card" onClick={() => onOpen(location)}>
      <span className="location-card__name">{location.name}</span>
      {statusLabel && (
        <span className={`location-card__status ${done ? "location-card__status--done" : ""}`}>
          {statusLabel}
        </span>
      )}
      <span className={done ? "location-card__count location-card__done" : "location-card__count"}>
        {total === null ? "Nog geen artikels" : `${counted} / ${total} geteld`}
      </span>
    </button>
  );
}
