/**
 * GLSL of the buildings and the far-view blocks. Written like `shaders.ts` for three.js `ShaderMaterial` on
 * WebGL 2; a move to WebGPU rewrites this file with the others.
 *
 * One unit geometry serves every building: a box (the body), a second ring of eight vertices on top of it (the
 * roof), a small pyramid (the spire) and four more boxes (the annexes). The vertex shader shapes roof, spire and
 * annexes per instance, so all buildings of a tile share one draw call. Normals come from screen-space
 * derivatives in the fragment shader, which keeps them correct for every shape without per-vertex data.
 *
 * What a building shows:
 * - **Roof** by kind of type, as before.
 * - **Building form** (`BuildingForm` in core) by what the type does: on the facade (how the windows sit, what the
 *   ground floor looks like) and by its annexes (canopy, portico, chimney, awning, clock tower, …): up to two for
 *   the eleven technical forms, up to four for a public service. A form that is only a guess from the name is
 *   drawn paler.
 * - **Public services** (forms 11 to 16) each have one sign that shows from afar and smaller ones for close
 *   by: police station (blue light, chequered band, patrol car), fire station (hose tower, red gates), hospital
 *   (white walls, helipad, H), post office (envelope on the roof, letter box, van), power plant (cooling tower or
 *   ringed chimney, power lines), customs gate (battlements, archway, barrier). An annex is a box whose top the
 *   form may narrow or push aside (`lean`): a pyramid, a cooling tower, a raised barrier. Signs are painted on a
 *   box, thin things are cut out of one. No form rests on colour alone, and none carries the sign of a
 *   real authority or company. What shines at night (blue light, ring of the helipad) shines steadily.
 * - **Windows:** one row per storey, and a storey is a fixed number of lines (`uStorey`), so heights can be
 *   counted. They fade out before they would get smaller than a few pixels; the storey lines stay.
 * - **Doors:** a public type has one to three entrances on its front, by the number of its public members; a type
 *   that is not public has only a small door at the back. Gates of stations, warehouses and factories stand open
 *   for public types and are shut otherwise.
 * - **Details from close by** (`render/facade-detail.ts`): the wall material repeats the building form at eye
 *   level (brick, glass raster, sheet metal, stone, tiles, boards, concrete, a riveted steel frame, bands under the
 *   windows, pilasters between them, plaster), from about 0.12 m per pixel,
 *   at every graphics level. Ornament, which means nothing, needs `uOrnament` (not on the lowest level): plinth and
 *   ground floor and the details of a roof from about 0.25 m per pixel, window frames, glazing bars and curtains
 *   (tone and style from the ID of the type, by day only) from about 0.12 m per pixel. Every pattern fades with its
 *   own period, so nothing flickers from afar; all of it steps back under a lens and at its dusk.
 * - **Landmarks** carry a golden band and a lantern on the roof.
 * - **Night**: everything above is drawn as by day and then graded once with `nightTone`, so a building
 *   keeps its hue and its details and loses its light. What must stand out (selection, highlight, hover) is graded
 *   less. After the grade the windows of a building that other types refer to are lit, in the one window colour;
 *   a building nobody refers to stays dark. From afar, where single windows are too small to draw, what is left of
 *   their light is a faint warm cast on the walls.
 * - **Hatching** (`STATE_HATCHED`): diagonal stripes over everything above, on walls, roofs and annexes and on
 *   the far-view blocks; `hatch-shaders.ts`. The outline of the selection stays free of it.
 * - **Under construction** (`render/construction.ts`): the facade code of a building rides in `iMeta.w` above its
 *   bit "opened" (`code * 2 + opened`). A renovation shows a new facade from the ground up to the share the code
 *   says, in courses, lighter and freshly jointed, and the old facade above it a little weathered; a demolition is
 *   grey with empty, dark windows that do not light up at night. The scaffold in front of it is
 *   `three/construction.ts`. Not on the far-view blocks.
 *
 * The front of every building is its south side (+z): that is where the camera stands at the start.
 * `render/building-shape.ts` computes the same heights for arcs, labels and tests; keep both in step.
 *
 * `#define BLOCK` strips roofs, annexes and surface detail for the far level.
 *
 * `#define GHOST` draws a building that is not there, or will not be: the preview of a drag in the build mode
 * and of a proposal, `three/drag.ts`. The same form, lighter and see-through; how it differs is per
 * instance (`iGhost`, `GhostLook` in `render/preview.ts`): hatched in the warning colour where it cannot stand, its
 * colour drained and thinner where it goes away, paler where its place is an estimate (the hatching of an estimate
 * comes with the state bit, as for every building whose state carries a doubt).
 */

export { BUILDING_FRAGMENT } from "./building-shaders/fragment.js";
export { BUILDING_VERTEX } from "./building-shaders/vertex.js";
