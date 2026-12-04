/**
 * Simulated references beside the solution for a generated model (`packages`, `outsideProjects`, `unresolved` on the
 * projects, `analyses.references`): what a provider like AICB or the reader of the project files writes, so the sample
 * city has a harbour, neighbour countries and border crossings.
 *
 * - Packages by layer, with well-known NuGet names: logging and dependency injection in the core, Entity Framework in
 *   the infrastructure, hosting and Serilog in the workers, Swagger and MediatR at the hosts, xUnit in the tests (the
 *   coverage collector under a condition, as a shared build file sets it). One infrastructure project writes
 *   `newtonsoft.json` in lower case and an older version: the same package, in two versions.
 * - Projects outside the solution in two neighbour folders: two found in `../Shared`, one missing in `../Platform.Auth`,
 *   and in larger solutions one not checked in a vendor folder.
 * - Unresolved references: an assembly whose file is missing, and in larger solutions a package no feed has.
 *
 * Deterministic: chosen by layer and position, no random stream. Only fields are added; types, relations and lots
 * stay as they are.
 */

import type { Model, PackageUse, Project } from "@codecivitas/core";

type Layer = "Contracts" | "Core" | "Infrastructure" | "Worker" | "Api" | "Web" | "Tests" | "Other";
const layerOf = (p: Project): Layer => {
  if (p.isTest) return "Tests";
  const last = p.name.split(".").pop() ?? "";
  return (["Contracts", "Core", "Infrastructure", "Worker", "Api", "Web"] as const).find((l) => l === last) ?? "Other";
};

/** Packages per layer: name, version, and on which projects of the layer (every n-th, from the first). */
const CATALOGUE: Record<Layer, [name: string, version: string, every?: number][]> = {
  Contracts: [["System.ComponentModel.Annotations", "5.0.0"], ["Newtonsoft.Json", "13.0.3"]],
  Core: [
    ["Microsoft.Extensions.Logging.Abstractions", "8.0.1"],
    ["Microsoft.Extensions.DependencyInjection.Abstractions", "8.0.1"],
    ["FluentValidation", "11.9.0", 2],
    ["AutoMapper", "13.0.1", 3],
  ],
  Infrastructure: [
    ["Microsoft.EntityFrameworkCore", "8.0.4"],
    ["Microsoft.EntityFrameworkCore.SqlServer", "8.0.4"],
    ["Polly", "8.3.1"],
    ["Dapper", "2.1.35", 2],
    ["StackExchange.Redis", "2.7.33", 3],
  ],
  Worker: [["Microsoft.Extensions.Hosting", "8.0.0"], ["Serilog", "3.1.1"], ["Serilog.Sinks.Console", "5.0.1"], ["Quartz", "3.8.1", 2]],
  Api: [["Swashbuckle.AspNetCore", "6.5.0"], ["Serilog.AspNetCore", "8.0.1"], ["MediatR", "12.2.0"]],
  Web: [["Serilog.AspNetCore", "8.0.1"], ["MediatR", "12.2.0"]],
  Tests: [["Microsoft.NET.Test.Sdk", "17.9.0"], ["xunit", "2.7.0"], ["xunit.runner.visualstudio", "2.5.7"], ["FluentAssertions", "6.12.0"]],
  Other: [],
};

export const SAMPLE_REFERENCES_LIMIT = "Simulated by the sample generator: well-known package names, not read from project files.";

export function simulateReferences(model: Model): void {
  const projects = model.projects.filter((p) => p.analyzed);
  const byLayer = new Map<Layer, Project[]>();
  for (const p of projects) {
    const list = byLayer.get(layerOf(p)) ?? [];
    list.push(p);
    byLayer.set(layerOf(p), list);
  }
  const production = projects.filter((p) => !p.isTest);
  /** The projects of a layer, or the first production project when the solution has none. */
  const of = (layer: Layer, count: number): Project[] => {
    const list = byLayer.get(layer) ?? [];
    return (list.length > 0 ? list : production.slice(0, 1)).slice(0, count);
  };
  const add = (p: Project, use: PackageUse) => (p.packages ??= []).push(use);

  for (const [layer, list] of byLayer) {
    list.forEach((p, i) => {
      for (const [name, version, every] of CATALOGUE[layer]) if (i % (every ?? 1) === 0) add(p, { name, version });
      if (layer === "Api" && i === 0) add(p, { name: "Microsoft.AspNetCore.Authentication.JwtBearer", version: "8.0.4" });
      if (layer === "Tests") {
        add(p, i % 2 === 0 ? { name: "Moq", version: "4.20.70" } : { name: "NSubstitute", version: "5.1.0" });
        add(p, { name: "coverlet.collector", version: "6.0.2", via: "Directory.Build.props", conditional: true });
      }
    });
  }
  // The same package in another spelling and an older version.
  const drift = (byLayer.get("Infrastructure") ?? [])[0];
  if (drift) add(drift, { name: "newtonsoft.json", version: "12.0.3" });

  const outside = (p: Project, name: string, path: string, found: boolean | undefined) => {
    const o: NonNullable<Project["outsideProjects"]>[number] = { name, path };
    if (found !== undefined) o.found = found;
    (p.outsideProjects ??= []).push(o);
  };
  const large = production.length >= 10;
  for (const p of of("Core", 3)) outside(p, "Shared.Kernel", "../Shared/src/Shared.Kernel/Shared.Kernel.csproj", true);
  for (const p of of("Worker", 2)) outside(p, "Shared.Messaging", "../Shared/src/Shared.Messaging/Shared.Messaging.csproj", true);
  for (const p of of("Api", 1)) outside(p, "Platform.Auth.Client", "../Platform.Auth/src/Platform.Auth.Client/Platform.Auth.Client.csproj", false);
  if (large) for (const p of of("Web", 1)) outside(p, "Acme.Pdf", "../../vendor/Acme.Pdf/Acme.Pdf.csproj", undefined);

  const infrastructure = of("Infrastructure", Infinity);
  const legacy = [...new Set([infrastructure[0], infrastructure[infrastructure.length - 1]])].filter((p): p is Project => p !== undefined);
  for (const p of legacy) (p.unresolved ??= []).push({ kind: "assembly", name: "Legacy.Interop", path: "lib/Legacy.Interop.dll", reason: "fileMissing" });
  if (large) {
    for (const p of of("Web", 1)) {
      (p.unresolved ??= []).push({ kind: "package", name: "Acme.Barcode", reason: "notFound", message: "Package Acme.Barcode 2.1.0 is not on any configured feed." });
    }
  }

  model.analyses = { ...model.analyses, references: { version: 1, source: "fact", by: "sample", limits: [SAMPLE_REFERENCES_LIMIT] } };
}
