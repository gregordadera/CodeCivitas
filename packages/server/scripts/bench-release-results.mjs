/**
 * The numbers of `bench-release.mjs`, apart from the browser that measures them: the clicks summed up, and two results
 * compared. A click counts only when the probe saw a frame drawn after it (`status: "shown"` of `clickProbe`); a click
 * that timed out is counted and named, never measured.
 *
 * A row of `compare` without a rating (`better: null`) says why in `unrated`: `noise` (a change within
 * `NOISE_PERCENT`), `hidden-page` (a frame rate of a run whose page was hidden: it does not count, so it is not
 * rated), `legacy-clicks` (a click time of a file from before 0.2.1, which may hold a wait that ran out), `no-value`
 * (a side has no number, e.g. no valid click).
 */

export const SCHEMA = "codecivitas-bench-release/1";
/** A change smaller than this (in percent) is called neither better nor worse by `--compare`. */
export const NOISE_PERCENT = 3;

/** The median, or null without values. */
export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10;
}

/** A click the probe saw drawn: status "shown" and a time. */
const isShown = (s) => s?.status === "shown" && typeof s.shownMs === "number" && Number.isFinite(s.shownMs);

/**
 * The clicks of a run: how many were asked for (`requested`), how many a drawn frame ended (`valid`), how many timed out
 * (`timedOut`, by the step they waited for in `timeouts`), and how many could not be made (`failed`, e.g. no point
 * picked the class; only when there are such); medians of the valid ones only, null when none is.
 */
export function summarizeClicks(target, requested, samples) {
  const valid = samples.filter(isShown);
  const timedOut = samples.filter((s) => s?.status === "timeout");
  const failed = samples.filter((s) => s?.status === "failed").length;
  const timeouts = {};
  for (const s of timedOut) timeouts[s.stage ?? "unknown"] = (timeouts[s.stage ?? "unknown"] ?? 0) + 1;
  return {
    target,
    requested,
    valid: valid.length,
    timedOut: timedOut.length,
    ...(timedOut.length > 0 ? { timeouts } : {}),
    ...(failed > 0 ? { failed } : {}),
    medianMs: median(valid.map((s) => s.shownMs)),
    selectedMedianMs: median(valid.map((s) => s.selectedMs)),
    arcs: valid[0]?.arcs ?? 0,
    samples,
  };
}

/** The line of the console for the clicks. */
export function clickLine(click) {
  const counts = `${click.requested} requested, ${click.valid} valid, ${click.timedOut} timed out${click.failed ? `, ${click.failed} could not be clicked` : ""}`;
  const why = click.timeouts ? ` (waiting for: ${Object.entries(click.timeouts).map(([k, n]) => `${k} ${n}`).join(", ")})` : "";
  if (click.medianMs === null) return `click to visible (${click.target.name}): no valid measurement; ${counts}${why}`;
  return `click to visible (${click.target.name}): median ${click.medianMs} ms of ${click.valid} valid (${counts}${why}; selected after ${click.selectedMedianMs} ms, ${click.arcs} arcs)`;
}

/** The clicks of a result as counts, also for a file from before 0.2.1 (no `valid`: its clicks did not tell a timeout apart). */
function clickCounts(r) {
  const c = r.click ?? {};
  if (typeof c.valid === "number") return { requested: c.requested ?? c.valid + (c.timedOut ?? 0), valid: c.valid, timedOut: c.timedOut ?? 0, known: true };
  const n = typeof c.count === "number" ? c.count : (c.samples ?? []).length;
  return { requested: n, valid: n, timedOut: 0, known: false };
}

/** Two results side by side: the measured numbers with their change, and what differs in how they were measured. */
export function compare(base, next) {
  if (base?.schema !== SCHEMA || next?.schema !== SCHEMA) throw new Error(`both files must be results of ${SCHEMA}`);
  const warnings = [];
  if (base.model.sha256 !== next.model.sha256) warnings.push(`the models differ (${base.model.id} ${base.model.sha256.slice(0, 12)} / ${next.model.id} ${next.model.sha256.slice(0, 12)})`);
  for (const k of ["size", "detail", "mode", "seconds", "headless", "gpu"]) if (JSON.stringify(base.settings[k]) !== JSON.stringify(next.settings[k])) warnings.push(`setting ${k} differs (${JSON.stringify(base.settings[k])} / ${JSON.stringify(next.settings[k])})`);
  if (base.graphics.level !== next.graphics.level) warnings.push(`graphics level differs (${base.graphics.level} / ${next.graphics.level})`);
  if (base.graphics.gpu !== next.graphics.gpu) warnings.push(`GPU differs (${base.graphics.gpu} / ${next.graphics.gpu})`);
  if (base.click?.target?.id !== next.click?.target?.id) warnings.push("the clicked class differs");
  if (base.hidden || next.hidden) warnings.push("a page was hidden during a run: its frame rates do not count");
  const clicks = { base: clickCounts(base), next: clickCounts(next) };
  for (const [side, r] of [["base", base], ["next", next]]) {
    const c = clicks[side];
    const name = `${r.codecivitas?.version ?? "?"}${r.label ? ` (${r.label})` : ""}`;
    if (!c.known) warnings.push(`${name}: its click times are from before 0.2.1, which did not tell a click without a drawn frame from a measured one`);
    else if (c.valid === 0) warnings.push(`${name}: none of ${c.requested} clicks gave a valid measurement (${c.timedOut} timed out): no click median`);
    else if (c.timedOut > 0) warnings.push(`${name}: ${c.timedOut} of ${c.requested} clicks timed out; the click median counts the ${c.valid} valid ones`);
  }
  // Frame rates count only from pages that stayed visible: with one hidden, their rows keep the numbers, unrated.
  const hidden = base.hidden === true || next.hidden === true;
  // Click times of a file from before 0.2.1 may hold a wait that ran out: kept, unrated.
  const legacyClicks = !clicks.base.known || !clicks.next.known;
  const metrics = [
    ["overview.avgFps", (r) => r.flights.overview.avgFps, true, hidden],
    ["overview.low1Fps", (r) => r.flights.overview.low1Fps, true, hidden],
    ["low.avgFps", (r) => r.flights.low.avgFps, true, hidden],
    ["low.low1Fps", (r) => r.flights.low.low1Fps, true, hidden],
    ["click.medianMs", (r) => r.click?.medianMs, false, false, legacyClicks],
    ["click.selectedMedianMs", (r) => r.click?.selectedMedianMs, false, false, legacyClicks],
    ["buildMs", (r) => r.buildMs, false, false],
  ];
  const rows = metrics.map(([metric, get, higherIsBetter, frameRateOfHiddenPage, legacy = false]) => {
    const x = get(base);
    const y = get(next);
    if (typeof x !== "number" || typeof y !== "number") return { metric, base: typeof x === "number" ? x : null, next: typeof y === "number" ? y : null, delta: null, percent: null, better: null, unrated: "no-value" };
    const delta = Math.round((y - x) * 10) / 10;
    const percent = x === 0 ? null : Math.round(((y - x) / x) * 1000) / 10;
    if (frameRateOfHiddenPage) return { metric, base: x, next: y, delta, percent, better: null, unrated: "hidden-page" };
    if (legacy) return { metric, base: x, next: y, delta, percent, better: null, unrated: "legacy-clicks" };
    // Within NOISE_PERCENT the change counts as noise: neither better nor worse.
    const changed = percent === null ? delta !== 0 : Math.abs(percent) >= NOISE_PERCENT;
    return changed ? { metric, base: x, next: y, delta, percent, better: higherIsBetter ? delta > 0 : delta < 0 } : { metric, base: x, next: y, delta, percent, better: null, unrated: "noise" };
  });
  return {
    schema: `${SCHEMA}-compare`,
    base: { version: base.codecivitas.version, label: base.label ?? null, clicks: clicks.base },
    next: { version: next.codecivitas.version, label: next.label ?? null, clicks: clicks.next },
    warnings,
    rows,
  };
}

/** A row of `compare` for the console; a value that is none shows as "none", a frame rate of a hidden page "not rated". */
export function compareLine(r) {
  const v = (x) => (x === null ? "none" : String(x));
  return `${r.metric.padEnd(22)} ${v(r.base).padStart(9)} → ${v(r.next).padEnd(9)} ${r.delta === null ? "" : `${r.delta > 0 ? "+" : ""}${r.delta}${r.percent === null ? "" : ` (${r.percent > 0 ? "+" : ""}${r.percent} %)`}`}${r.better === null ? (r.unrated === "hidden-page" ? "  not rated (page hidden)" : r.unrated === "legacy-clicks" ? "  not rated (clicks before 0.2.1)" : "") : r.better ? "  better" : "  worse"}`.trimEnd();
}
