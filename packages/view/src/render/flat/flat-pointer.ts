/**
 * The mark of the node another part of the window points at (`CityRenderer.setPointer`, `render/pointer-mark.ts`) on
 * the 2D map: the same forms as in the city, flat. A building is filled with the pointer colour and gets a ring of a
 * least size, an arrowhead over it and a short beam, all with a dark rim; an area gets a wash and a thick outline,
 * and the beacon at its middle while it is small on screen. Painted over everything else of the map, names included,
 * in a few strokes: a change of the target paints one frame and no picture of the city.
 */

import { areaBeaconShow, POINTER, ringRadiusPx, type PointerTarget } from "../pointer-mark.js";

type ToScreen = (x: number, z: number) => [number, number];

/** Paints the mark; `ping` is the phase of the ping (0..1) or null where it stands still. */
export function paintPointer(ctx: CanvasRenderingContext2D, target: PointerTarget, toScreen: ToScreen, scale: number, ping: number | null): void {
  const [rx, rz, rw, rd] = target.rect;
  const [x0, y0] = toScreen(rx, rz);
  const w = Math.max(2, rw * scale);
  const h = Math.max(2, rd * scale);
  const cx = x0 + w / 2;
  const cy = y0 + h / 2;
  ctx.save();
  ctx.setLineDash([]);
  ctx.lineJoin = "round";
  let beacon = 1;
  let ring: number = POINTER.ringMinPx;
  if (target.kind === "building") {
    // The building itself, strongly tinted, with a dark edge.
    ctx.globalAlpha = POINTER.tint + 0.25;
    ctx.fillStyle = POINTER.color;
    ctx.fillRect(x0, y0, w, h);
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = POINTER.rim;
    ctx.strokeRect(x0 - 0.75, y0 - 0.75, w + 1.5, h + 1.5);
    ring = Math.min(90, ringRadiusPx(Math.max(w, h)));
  } else {
    // A wash over the area and a thick outline: a dark rim on both sides of the band.
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = POINTER.color;
    ctx.fillRect(x0, y0, w, h);
    ctx.globalAlpha = ping === null ? 1 : 1 - 0.3 * Math.sin(ping * Math.PI);
    const inset = POINTER.outlinePx / 2 + 1.5;
    ctx.lineWidth = POINTER.outlinePx + 3;
    ctx.strokeStyle = POINTER.rim;
    ctx.strokeRect(x0 + inset, y0 + inset, Math.max(0, w - 2 * inset), Math.max(0, h - 2 * inset));
    ctx.lineWidth = POINTER.outlinePx;
    ctx.strokeStyle = POINTER.color;
    ctx.strokeRect(x0 + inset, y0 + inset, Math.max(0, w - 2 * inset), Math.max(0, h - 2 * inset));
    ctx.globalAlpha = 1;
    beacon = areaBeaconShow(Math.sqrt(w * h));
  }
  if (beacon > 0.004) {
    ctx.globalAlpha = beacon;
    paintBeacon(ctx, cx, cy, ring, ping);
  }
  ctx.restore();
}

/** Ring around (cx, cy), arrowhead above it pointing down, a beam above that; the ping as a widening ring. */
function paintBeacon(ctx: CanvasRenderingContext2D, cx: number, cy: number, ring: number, ping: number | null): void {
  const base = ctx.globalAlpha;
  const tip = cy - ring - POINTER.gapPx;
  const headTop = tip - POINTER.headHeightPx;
  const beamBottom = tip - POINTER.headHeightPx * 0.7;
  const beamTop = beamBottom - POINTER.beamPx;
  const head = () => {
    ctx.beginPath();
    ctx.moveTo(cx, tip);
    ctx.lineTo(cx - POINTER.headWidthPx / 2, headTop);
    ctx.lineTo(cx + POINTER.headWidthPx / 2, headTop);
    ctx.closePath();
  };
  // Beam: a fading bar, its rim first.
  const fade = ctx.createLinearGradient(0, beamBottom, 0, beamTop);
  fade.addColorStop(0, POINTER.color);
  fade.addColorStop(1, "rgba(26,216,255,0.15)");
  // Its rim fades with it, so the top reads as light and not as a dark pole.
  const rimFade = ctx.createLinearGradient(0, beamBottom, 0, beamTop);
  rimFade.addColorStop(0, POINTER.rim);
  rimFade.addColorStop(1, "rgba(4,18,28,0)");
  ctx.globalAlpha = base * 0.7;
  ctx.fillStyle = rimFade;
  ctx.fillRect(cx - POINTER.beamWidthPx / 2 - 1.5, beamTop, POINTER.beamWidthPx + 3, beamBottom - beamTop);
  ctx.globalAlpha = base;
  ctx.fillStyle = fade;
  ctx.fillRect(cx - POINTER.beamWidthPx / 2, beamTop, POINTER.beamWidthPx, beamBottom - beamTop);
  // Ring and arrowhead with a dark rim.
  ctx.lineWidth = POINTER.ringWidthPx + 3;
  ctx.strokeStyle = POINTER.rim;
  ctx.beginPath();
  ctx.arc(cx, cy, ring, 0, Math.PI * 2);
  ctx.stroke();
  head();
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.lineWidth = POINTER.ringWidthPx;
  ctx.strokeStyle = POINTER.color;
  ctx.beginPath();
  ctx.arc(cx, cy, ring, 0, Math.PI * 2);
  ctx.stroke();
  head();
  ctx.fillStyle = POINTER.color;
  ctx.fill();
  if (ping !== null) {
    ctx.globalAlpha = base * (1 - ping) * 0.9;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, ring * (1 + (POINTER.pingGrow - 1) * ping), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = base;
}
