/**
 * The measured coverage in `details`: the type's own lines and those of each member, from the
 * coverage file the server read (`coverage.ts`). Absent without a coverage file, so the card of a solution without
 * one stays as it was.
 */

import type { CoverageTuple, TypeDetails } from "@codecivitas/core";

export interface CoverageDetails {
  coverage?: CoverageTuple;
  stale?: true;
  members: Map<string, CoverageTuple>;
}

export function withCoverage(details: TypeDetails, c: CoverageDetails | null): TypeDetails {
  if (!c) return details;
  const out: TypeDetails = { ...details };
  if (c.coverage) out.coverage = c.coverage;
  if (c.stale) out.coverageStale = true;
  if (c.members.size > 0) out.members = details.members.map((m) => (c.members.has(m.id) ? { ...m, coverage: c.members.get(m.id)! } : m));
  return out;
}
