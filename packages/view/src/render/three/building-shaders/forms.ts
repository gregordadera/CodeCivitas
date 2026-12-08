/**
 * What both shaders of the buildings know of the building forms: their numbers, and for the vertex shader the wall
 * material of each form with the look of each material (`render/facade-detail.ts`).
 */

import { hasFigure, MATERIAL_LOOK, WALL_MATERIAL_OF_FORM, WallMaterial } from "../../facade-detail.js";

/** Must match `BuildingForm` in core/townscape.ts. */
export const FORMS = /* glsl */ `
const int FORM_OFFICE = 0;
const int FORM_HALL = 1;
const int FORM_STATION = 2;
const int FORM_WAREHOUSE = 3;
const int FORM_FACTORY = 4;
const int FORM_HOUSE = 5;
const int FORM_SHOP = 6;
const int FORM_SCHOOL = 7;
const int FORM_SHED = 8;
const int FORM_KIOSK = 9;
const int FORM_FRAME = 10;
const int FORM_POLICE = 11;
const int FORM_FIRE = 12;
const int FORM_HOSPITAL = 13;
const int FORM_POST = 14;
const int FORM_POWER = 15;
const int FORM_CUSTOMS = 16;
`;

const looks = Object.values(WallMaterial).map((m) => MATERIAL_LOOK[m]);
const vec4s = (values: number[][]) => values.map((v) => `vec4(${v.map((n) => n.toFixed(3)).join(", ")})`).join(", ");
/** Wall material per form and the look of each material (render/facade-detail.ts), for the vertex shader. */
export const MATERIAL_TABLES = /* glsl */ `
const int WALL_MATERIAL[17] = int[17](${WALL_MATERIAL_OF_FORM.join(", ")});
const vec4 MAT_A[${looks.length}] = vec4[${looks.length}](${vec4s(looks.map((l) => [l.course, l.length, l.shift, l.tone]))});
const vec4 MAT_B[${looks.length}] = vec4[${looks.length}](${vec4s(looks.map((l) => [l.across, l.along, l.rib, l.base]))});
const vec4 MAT_C[${looks.length}] = vec4[${looks.length}](${vec4s(looks.map((l) => [l.band, l.pilaster, l.steel, hasFigure(l) ? 1 : 0]))});
`;
