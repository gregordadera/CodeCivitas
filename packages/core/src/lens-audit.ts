/**
 * The data of the package audit (AICB 0.5.530.212): the packages with known
 * vulnerabilities per city, direct ones (`packages[].vulnerabilities`, a lot in the harbour) and transitive ones
 * (`vulnerablePackages`), with the worst severity.
 *
 * What the audit covered stands beside it: a project the audit did not run for (`notAudited`, `unknown`,
 * `noAuditData`) has no finding because nothing was checked, not because it is clean. Deprecated packages and old
 * target frameworks are not in the restore output and not here.
 */

import { readPackageAudit, readVulnerabilities, worstSeverity } from "./model-facts.js";
import type { Model, PackageAudit, Vulnerability, VulnerabilitySeverity } from "./model.js";

export interface AuditFinding {
  name: string;
  resolved?: string;
  /** A package the project references itself; else one it pulls in transitively. */
  direct: boolean;
  vulnerabilities: Vulnerability[];
  worst: VulnerabilitySeverity;
}

export interface AuditLens {
  audit: PackageAudit;
  /** Per project ID with a finding: its findings, worst first. */
  byProject: Record<string, AuditFinding[]>;
  /** Per project ID the worst severity of its findings. */
  worstByProject: Record<string, VulnerabilitySeverity>;
  /** Project IDs the audit did not check (not audited, unknown, no audit data). */
  notChecked: string[];
}

const RANK: Record<VulnerabilitySeverity, number> = { low: 0, moderate: 1, high: 2, critical: 3 };

/** The package audit; null when the model was not audited (`analyses.references` before version 3). */
export function auditLens(model: Pick<Model, "projects" | "analyses">): AuditLens | null {
  const audit = readPackageAudit(model);
  if (!audit) return null;
  const byProject: Record<string, AuditFinding[]> = {};
  const worstByProject: Record<string, VulnerabilitySeverity> = {};
  for (const p of model.projects) {
    const findings: AuditFinding[] = [];
    const add = (name: unknown, resolved: unknown, raw: unknown, direct: boolean) => {
      const vulnerabilities = readVulnerabilities(raw);
      const worst = worstSeverity(vulnerabilities);
      if (typeof name !== "string" || name === "" || !worst) return;
      findings.push({ name, ...(typeof resolved === "string" && resolved !== "" ? { resolved } : {}), direct, vulnerabilities, worst });
    };
    for (const pkg of p.packages ?? []) add(pkg.name, pkg.resolved, pkg.vulnerabilities, true);
    for (const pkg of p.vulnerablePackages ?? []) add(pkg.name, pkg.resolved, pkg.vulnerabilities, false);
    if (findings.length === 0) continue;
    findings.sort((a, b) => RANK[b.worst] - RANK[a.worst] || Number(b.direct) - Number(a.direct) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    byProject[p.id] = findings;
    worstByProject[p.id] = findings[0]!.worst;
  }
  const notChecked = [...new Set([...(audit.notAudited ?? []), ...(audit.unknown ?? []), ...(audit.noAuditData ?? [])])];
  return { audit, byProject, worstByProject, notChecked };
}
