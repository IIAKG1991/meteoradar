import { LOCATIONS } from "./weather";
import districts from "./districts.json";

export type ParentMapping = {
  from: string;
  to: string;
  verified: boolean;
  provenance: { source: string; revision: string; effectiveDate: string };
};

// Saved OSM membership accepted for reference navigation, not legal boundaries.
const confirmedParents: readonly ParentMapping[] = districts.legacyParents;

export function resolveLocation(
  value: unknown,
  catalog: readonly { id: string; cityId: string }[] = LOCATIONS,
  mappings: readonly ParentMapping[] = confirmedParents,
): { id: string; reason: "current" | "migrated" | "fallback" } {
  if (typeof value === "string" && catalog.some((l) => l.id === value))
    return { id: value, reason: "current" };
  const candidates = mappings.filter((m) => m.from === value);
  const parent = candidates.length === 1 ? candidates[0] : undefined;
  if (
    parent?.verified &&
    parent.provenance.source.trim() &&
    parent.provenance.revision.trim() &&
    parent.provenance.effectiveDate.trim() &&
    parent.to !== "moscow" &&
    catalog.some((l) => l.id === parent.to && l.cityId === "moscow")
  )
    return { id: parent.to, reason: "migrated" };
  return { id: "moscow", reason: "fallback" };
}
