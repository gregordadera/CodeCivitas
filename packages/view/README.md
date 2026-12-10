# @codecivitas/view

Renderer, user interface and bridges of CodeCivitas. It contains the **renderer**, the **window page** the server serves
(see below) and the bridge to the server. The renderer is an
implementation of `CityRenderer` (`src/render/types.ts`) on three.js that shows any valid city package
(`codecivitas.city/0.1`) as a city you can move through.

```ts
import { createCityRenderer } from "@codecivitas/view";

const renderer = createCityRenderer();
renderer.mount(canvas);
renderer.load(city); // CityPackage from the layout
await renderer.frame({ nodes: [node], transition: "fly" });
```

## How it is built

```
src/render/
  types.ts          the CityRenderer contract
  math.ts           vectors, matrices, rays, frustum          ┐
  city-index.ts     tiles, blocks and draw order of a package │
  lod.ts            level of detail per tile by screen size   │ pure logic,
  pick.ts           ray test: tile → block → building         │ no GPU, tested in Node
  framing.ts        "frame these nodes" → camera pose         │
  collision.ts      keeps framed destinations out of buildings│
  drive.ts          W A S D, arrows, Q/E, PgUp/PgDn: driving  │
  tilt.ts           tilt of the camera: flatter near the ground│
  detail.ts         five graphics levels and their automatic  │
  map-view.ts       map from above: projection, zoom, way back│
  ground-view.ts    the ground a view shows, as an outline    │
  labels-layout.ts  which labels are shown, without overlap   │
  arc-geometry.ts   shape of the arcs: bundling, height, lanes│
  arc-style.ts      colour by kind, width by count, taper     │
  growth.ts         build-up: which building rises when       │
  cutaway.ts        opened building: slabs, picking, anchors  │
  building-shape.ts storey, rows of windows, top of a building│
  greens.ts         free land: parks, meadows, plazas, gravel │
  scatter.ts        where trees, people and cars stand        │
  town-colors.ts    colours of the townscape, day and night   │
  airport.ts        airport: site, routes, aircraft over time │
  airport-model.ts  aircraft and airport boxes as arrays      │
  land-rects.ts     rectangles and intervals of the landscape │
  land-mesh.ts      solid shapes of the landscape as one mesh │
  ways.ts           roads, bridges, ferries: pieces and props │
  landscape.ts      forest, water, mountains, coast           │
  abroad-view.ts    harbour, countries in fog, border posts   │
  land-scene.ts     all of it for one package, and picking    │
  daylight.ts       appearance × lens → time of day           ┘
  three/            everything that touches three.js
    renderer.ts     the renderer: hands every member on to its parts
    renderer/       its parts: lifetime of the context, frame loop, what follows the camera, layers, city, camera
                    motion, picks, previews, marks, sites, agents, graphics level, postcard, benchmark, stats
    camera-rig.ts   camera-controls plus map logic (pan, zoom to pointer, flights, map from above)
    camera-rig/     its parts: place, projection, tilt, flights, steering, input, frame, lifetime
    buildings.ts    buildings and far-view blocks, one instanced draw call per tile and level
    plates.ts       ground plates for land, regions, cities, districts: meadow, water, asphalt, paving
    ground.ts       the sky, and the green on free land (parks, meadows, plazas, gravel)
    life.ts         trees, people and cars as instances per grid cell; the short arrival after a flight
    airport.ts      the airport outside the land and the aircraft of the agents, at most four draw calls
    landscape.ts    landscape and abroad: flat surfaces, solid shapes and fog, three draw calls
    labels.ts       glyph quads; glyph-atlas.ts builds the distance-field font atlas at run time
    frame-meter.ts  what a frame costs, for the automatic of the graphics levels
    arcs.ts         all arcs as one mesh, light pulse
    cutaway.ts      the opened building as slabs, one instanced draw call; opening and closing
    dusk.ts         day and dusk: one uniform, the GLSL for it, the transition
    shaders.ts      GLSL of plates and labels
    building-shaders.ts  GLSL of the buildings: facade by form, windows, doors, annexes
    building-shaders/    the GLSL pieces by task: vertex, fragment, walls, roofs, annexes, signs
    town-shaders.ts GLSL of sky, green, soft shadows, trees, people and cars
    arc-shaders.ts  GLSL of the arcs
    airport-shaders.ts  GLSL of the airfield, its buildings, the aircraft and their shadows
    landscape-shaders.ts  GLSL of the ground of the landscape, its solid shapes and the fog
    theme.ts        colours
```

- **Tiles.** A square grid over the land; a building belongs to the tile of its lot centre. A tile is
  drawn as individual buildings or, once its buildings would be smaller than a few pixels, as one block per
  district. Tiles outside the view are skipped.
- **Attributes only.** `setStates` and `setColors` rewrite per-instance numbers (state bits, palette index)
  and re-upload the tiles that changed. Geometry is never rebuilt.
- **Draw on change.** Frames are requested by camera movement, state changes and resizes; an idle view does
  not draw. A change of the time of day (0.26 s) and the light pulse on new arcs (2.2 s) end by themselves.
- **Day and dusk.** `setDaylight("dusk")` turns the city dark: unlit silhouettes, dark ground, light labels.
  What a lens highlights glows in the colour the lens gave it. Only the uniform `uDusk` changes.
- **Night and deep dusk** (dark mode, `render/daylight.ts`). `night` is the day of dark mode: dark ground, the
  districts lighter than their streets, buildings in the colour of their project with less light, light labels,
  signs on dark plates. Nothing glows, except that the windows of buildings other types refer to are lit
  (`isReferenced`: fan-in above zero); from afar that light is a faint warm cast on the walls. `deep-dusk` is the
  dusk of dark mode, darker than the dusk of light mode (`DEEP_DUSK`), so "asking" stands apart from the night as
  clearly as the dusk does from the day. The night reaches the shaders as colours, not as a branch: every colour
  of the theme is a uniform that `ThemeColors` moves from its day value to its night value (`THEME`,
  `THEME_NIGHT`), and colours from the model are graded with one multiply-add (`NIGHT_TONE`), the identity by day.
  So no draw call and no pass is added, and a frame costs the same at every time of day. A change of the
  appearance moves only `uNight`, a change of the lens only `uDusk`. Before the first frame a change is a cut.
- **Tilt** (`render/tilt.ts`). Right or middle drag, two fingers and `PageUp`/`PageDown` tilt the view between
  almost straight down and almost level (82.8° from the vertical far away, 85.5° close to the ground; never past
  the horizon, and never so flat that the eye would sink below 1.5 m). Close to the ground the view turns
  flatter by itself: from an eye height of about 60 m on, down to about 78° at street level (3 m), where one
  stands in a street and looks ahead. Zooming out turns it steeper again. The tilt is a function of the height of
  the eye, so it changes only while the wheel or a pinch moves the camera anyway; nothing is animated, and the
  same place shows the same tilt whichever way the camera came. What is remembered is the *chosen* tilt, the
  tilt the view has far from the ground; near the ground the rule adds to it (up to 38°). Whenever the user
  tilts or a flight arrives, the chosen tilt is read back from what is on screen, so nothing moves at that
  moment: a flight keeps the tilt of its pose, a tilt by hand holds at every height. The wheel keeps the point
  under the pointer in its place while the view tilts. Reference for "near the ground" is the ground, not the
  roofs, so the view does not rock when it passes over buildings. Collision and the lowest eye height apply as
  before. On the map from above tilting is off.
- **Graphics levels** (`render/detail.ts`). Five levels; level 3 is the renderer as it was before there were
  levels. A level sets:

  | | 1 | 2 | 3 | 4 | 5 |
  |---|---|---|---|---|---|
  | pixel ratio (× the display's, within limits) | 0.5 (0.75 … 1) | 0.75 (1 … 1.5) | 1 (… 2) | 1.25 (1.25 … 2) | 1.5 (1.5 … 2.5) |
  | individual buildings from (pixels) | 6 | 4.5 | 3 | 2.2 | 1.5 |
  | annexes, bays and porches from (pixels) | 26 | 16 | 11 | 8 | 6 |
  | soft shadows at the foot of buildings | no | yes | yes | yes | yes |
  | trees, people, cars: sizes they need × | 2.2 | 1.5 | 1 | 0.75 | 0.55 |
  | windows: distance they reach × | 0.6 | 0.8 | 1 | 1.25 | 1.5 |
  | signs at most | 12 | 24 | 36 | 48 | 60 |
  | segments per arc | 24 | 32 | 48 | 64 | 96 |

  Only thresholds, uniforms and the size of the drawing buffer change; no geometry is rebuilt except the one
  mesh of the arcs. Nothing that has a meaning is taken away, it only appears later; the selection, marks, the
  arcs of a lens and the labels of landmarks are the same at every level.
- **Auto** (`DetailGovernor` in `render/detail.ts`, `three/frame-meter.ts`). `setDetail("auto")` lets the renderer
  choose. It measures only frames in which the camera moves (an idle view draws nothing and measures nothing)
  and takes the middle half of 30 of them (their mean: like a median, single slow frames do not count, and it still
  resolves tenths where the browser's clock ticks in whole milliseconds). Below 5 ms the next higher level is due, above 7 ms the next lower one;
  in between nothing happens. A change waits until the camera rests, so the picture does not jump in the middle
  of a flight; only a lower level that stays due for 45 frames of one movement is taken at once. After a change
  the first 8 frames are left out, a level holds for at least 2 s, and the automatic remembers what a step cost,
  so it does not go up and down at a boundary.

  *What a frame costs* cannot be read from the time between two animation frames: the browser waits for the
  display. Where the graphics card has a timer (`EXT_disjoint_timer_query_webgl2`: Chrome, Edge) the cost is the
  time the card worked plus the time of the script plus an allowance for the browser's graphics process, which
  the timer does not see. Elsewhere (Firefox) every fourth moving frame is measured the way the benchmark `sync`
  measures: draw, then read one pixel back, which returns when the card has finished. Before such a frame one
  pixel is read to wake the way to the card, which otherwise adds a delay of several milliseconds that is not
  cost. Both read the same as the benchmark `sync` when the card runs at the same clock.

  *The clock of the card.* A card that is busy for a small part of the time lowers its clock, and the same frame
  then costs up to twice as much; less detail means less load and a lower clock still. A limit in milliseconds
  alone therefore walks down to the lowest level on a card that has most of its time to spare. So a lower level
  is due only if a frame costs more than 7 ms *and* fills more than 42 % of the time between two frames (7 ms of
  the 16.7 ms at 60 Hz: on displays from 60 Hz on the limit is 7 ms itself; in a remote session with 32 frames
  per second it is 13 ms). Stepping up needs less than 5 ms as measured, which errs on the careful side.
- **Arcs.** One indexed mesh. Each arc is a ribbon along a B-spline: it runs over the hubs of its districts and
  cities together with the arcs that share them, and comes down on its target. Width in pixels by count
  (logarithmic), narrowing from the source to the target; dashes mean uncertain. Tiles that hold a highlighted
  building are drawn as buildings at every distance.
- **Where an arc attaches.** At a building: the very top, above lantern and spire (`roofTop`), with a short stem
  straight up and a small plug, so the arc visibly belongs to the building before it joins a bundle. At a district
  or city that stands for collapsed ends: on the ground at the border of its plate, on the side that faces the other
  end. The height of an arc follows the roofs under its way (`roofGrid`), not the tallest roof of the district.
  A second pass draws the pieces hidden behind buildings faintly, so an arc never seems to end in the air.
- **Cutaway.** `setCutaway` draws one building, the opened one, as a stack of slabs: one box per slab on the
  footprint of the building, at most 256, in one draw call. The body of that building leaves the building layer
  meanwhile (one byte per instance), its roof stays as a lid, and its tile is drawn as buildings at every
  distance. Opening pushes the slabs apart by a seam, from the top down, in 0.34 s and fades their colours in;
  closing runs back. With reduced motion, in a hidden tab and after a context loss it is a cut. The slab
  being read carries a frame, a subdued slab is mixed towards the ground. `pickSlab` is a ray test against the
  slabs; a building in front takes the pointer. On the map from above the building is shown closed.
- **Framing.** A flight keeps the compass direction. A small building among tall ones is framed with room for its
  district (at least 0.8 × its tallest building), and for buildings and districts the camera tilts steeper until
  nothing else stands in the line of sight. An opened building (`distance: "floors"`) is the exception: its
  floors are on the facades, and tilting steeper would leave only the roof. Its pose looks for a side from which
  the facade is free: the current direction first, then turned in steps of 45°, each at three tilts.
- **Context loss.** GPU objects are rebuilt from the retained package and state after a restore.
  `suspend()` releases the WebGL context, `resume()` brings the city back.
- **Picking** returns what is drawn: a building, the district of a far-view block, or the district, city or
  region whose ground is hit. Empty land and sky give `null`.
- **Map from above.** `setMapView(true)` shows the same scene straight down with north up: plates, buildings,
  states, colours, arcs and labels are the ones of the city. It is orthographic, so a footprint stays a footprint
  at the edge of the screen and no facade shows; a perspective camera looking down would lean every tall building
  outwards. The change is one blended projection (`lensProjection`): the image of a camera that moves back while
  its field of view narrows, until the eye is infinitely far away. The ground in the centre keeps its place and
  size, only the lean fades (0.55 s; a cut with reduced motion). camera-controls keeps the orbit, so
  limits, flights and driving are shared; the scale of the map is the orbit distance. Height shows as brightness
  of the roofs (uniform `uFlat`). The camera is lifted above the tallest roof, which changes the clip planes but
  not the image.
- **Build-up.** `grow(starts)` lets buildings rise: one start delay per building as an instance attribute, one
  clock uniform, the rise itself in the vertex shader. Nothing is rebuilt per frame, and frames are drawn
  continuously only while something grows. The clock ends on a timer, so it also ends in a hidden tab.
  A far-view block in which some buildings rise and others stand is left out for the time of the build-up, and its
  buildings are drawn one by one by a mesh that shares the data of the near level. What sits on a rising building is
  moved on the CPU with every frame of the build-up (`setGrowth` of the layers), from pure rules in
  `render/growth.ts`. With `sinkSeconds` the buildings sink first: the clock of the shader runs back. The 2D map
  shrinks them into the middle of their lots over the same time.
- **Building land.** A `site` package shows the project names on the lots; long names wrap at their dots.

### Townscape

What a building looks like follows from the package alone and is the same on every start.

- **Building forms.** Seventeen forms (`BuildingForm`): office, town hall, station, warehouse, factory, house, shop,
  school, shed, kiosk, framework, and the public services police station, fire station, hospital, post office, power
  plant and customs gate. The form is one instance attribute; the facade is drawn in the fragment shader, and what
  stands at or on a building are annexes: up to four more boxes of the same instanced mesh (two for the eleven
  technical forms: canopy, portico, chimney, awning, clock tower, …). The form may narrow the top of such a box or
  push it aside, so a box is also a pointed roof, a cooling tower or a raised barrier; signs and thin things (a
  flag, power lines, battlements) are painted on a box or cut out of it. A form that is only a guess has paler
  details. A landmark carries a gold band and a lantern and stands on a square.
- **Public services** (forms 11 to 16). Each has one sign that shows from afar and smaller ones for close by:

  | Form | From afar | Close by |
  |---|---|---|
  | police station | blue light on the roof | chequered band round the building, sign with a shield over the entrance, patrol car |
  | fire station | hose tower with a pointed roof | large gates with red frames, red also when they stand open |
  | hospital | white walls, helipad with a ring and an H | board with a white H on blue (never a cross), canopy |
  | post office | envelope on the roof | letter box, van at a loading ramp |
  | power plant | cooling tower on a low plant, ringed chimney at a tall one; power lines between two masts on the roof | cabinet with a high-voltage sign |
  | customs gate | battlements round a level roof | archway through the building, barrier, booth |

  No colour is the only sign of a form: every form has a shape or a pattern of its own (checks, rings, stripes, a
  letter), so they stay apart without colour. A public type has its gates and its barrier open, a type that is not
  public has them shut, as with stations and warehouses. At night the blue light and the ring of the helipad shine
  steadily, whether or not other types refer to the building; nothing blinks. A lens dims them like every detail.
  The lantern of a landmark takes the place of what the form would put on the roof (blue light, helipad, envelope,
  power lines, battlements). Battlements cover the roof, so `roofTop` counts them (`serviceCrown`): arcs and signs
  attach above them.
- **Forms beyond the shaders.** `drawnForm` (`render/building-shape.ts`) maps every form of the package to one the
  shaders know. Today that is every form of core; `STAND_IN_FORMS` is empty and stays as the place for a form that
  core adds before the renderer has a building for it. A value beyond the table is drawn as an office, and the city
  key then says "drawn as an office for now". `test/building-shape.test.ts` keeps the forms of the shaders in step
  with core.
- **Windows and doors.** One row of windows per storey; a storey stands for a round number of lines of code close
  to 3.2 m (`storeyOf`), so heights can be counted. Windows fade out once a storey is smaller than a few pixels; the
  storey lines stay. A public type has one to three doors at the front (south), a type that is not public only a
  small door at the back. The colour of lit windows is a uniform of its own, for the night.
- **Ground.** Meadow outside, water along the border of every region, asphalt as the street level of a city, paving
  in a district, a fence around a test project, a sky with a gradient. No relief: heights stay comparable.
- **Free building land** is green: the largest free rectangles of every district are parks with paths, those of a
  city are meadows (`greens.ts`). The lot of a removed type is gravel.
- **Life.** Trees stand in parks and along the edge of a city. People stand in front of buildings that much other
  code uses (`peopleFor(fanIn)`, 0 to 12). Cars stand on the ring roads of two cities with a main connection, on the
  sides that face each other, pointing the way of the dependency (`carsFor`). All of them are instances of three
  small meshes, one draw call per grid cell and kind, drawn only while large enough on screen and thinned out with
  the distance. At rest nothing moves. After a flight people and cars arrive once (2.2 s), then the view is still
  again; with reduced motion, on the map from above and at dusk there is no arrival. At dusk people and
  cars are gone and trees are dark shapes.
- **Signs.** A building that is large enough on screen (30 px) carries its class name on a small plate above its
  roof: the largest first, without overlap, at most 36, none for a roof hidden behind another building. Long names
  are cut to 22 characters. Selected buildings and landmarks always have their name. At dusk the signs are off, so
  the labels of the lens lead.
- **Soft shadow.** A dark fringe on the ground around the foot of every near building; no shadow maps.
- **Cost.** Annexes, shadows, windows and life exist only for near tiles. On an entry-level graphics card a frame
  costs about a third more in the overview and about half more close up than before the townscape.

### Airport

**Live.** The aircraft lands and takes off as the agent comes and goes, without reloading. With a
server that signals tool calls, the light is on for 8 s after the last call; with an older one, 20 s after a scene of
the agent.

Outside the land, at the middle of its east side, lies a small airport: a runway, a taxiway, an apron with three
gates and two more stands, a terminal and a tower. It is where agents arrive.

- **What it means.** An aircraft at a gate is an agent that is connected, with its name on a sign above it. When
  an agent connects its aircraft approaches, lands and rolls to a gate; when it leaves, the aircraft is pushed
  back, rolls to the runway and takes off. A window that opens while the agent is already connected shows the
  aircraft at the gate at once. Without an agent the airport is empty and still: nothing moves there unless it
  shows something real.
- **Working.** While an agent works, the cab of the tower, the lamp at its gate and a ring on the ground around
  its aircraft glow in the colour of the agent (the violet the cockpit uses for what an agent did). The light
  fades in and out once (0.9 s) and is steady in between; nothing blinks. An agent counts as working for 20
  seconds after a scene of its own arrived (`src/app/agents.ts` says why 20).
- **Where and how large.** East, because the south is where what everything depends on lies, the north is the
  horizon of the first view and the panels open at the left. The size is fixed in metres in the scale of the
  buildings (the runway is 220 m long, an aircraft 18 m), whatever the size of the land, at 48 m from its edge.
  The runway runs along the edge, so every flight stays beside the land and none crosses it. `render/airport.ts`
  holds all sizes (`AIRPORT`) and the side (`AIRPORT_SIDE`).
- **Not part of the city.** The airport is no node: `frame`, "whole land", the mini map, picking, hover, selection,
  driving into buildings and `look` do not know it. The camera may go there, and the map from above shows it at
  the edge. A click on an aircraft says who it is and since when ("Claude · connected since 15:43") in the status
  line and changes nothing else.
- **Time, not frames.** `AirportTraffic` is a state machine over time: where an aircraft is follows from when its
  agent came or went. One aircraft moves at a time (one runway, one taxiway); others wait at their gate or
  outside the picture. A landing takes about half a minute, a departure with pushback about 45 s. The renderer
  draws frames only while an aircraft moves or a light fades *and* the airport is in view; a flight nobody
  watches costs nothing and has still happened when the camera turns back.
- **Times of day.** By day the lamps are small dark dots. At night the edge lights of the runway (warm), the
  taxiway (blue) and the lamps of the apron are on, the surfaces are dark. At dusk and deep dusk, while a lens
  asks, the airport steps back like the green: dark shapes, lights subdued, name signs off.
- **Graphics levels.** Level 1 draws the surfaces without markings and lamps, no terminal and no tower, and a
  plain aircraft (body, wings, fin) that stands at its gate without a flight; the ring of a working agent stays.
  From level 2 on everything is drawn.
- **Cost.** At most four draw calls (surfaces, buildings, aircraft, their shadows) and about 1 150 triangles
  once an agent is connected, two draw calls and 240 triangles without one. Geometry is built once; while an
  aircraft moves, two small instance buffers are written. With the airport behind the camera it adds no draw call.
- **Legend.** The city key ends with "Beyond the land": what the airport is and what its light means. The section
  is there only if the renderer draws an airport (`stats().airport`).

### Landscape and abroad

Between the cities lies what the borders of the solution mean, and behind the land what the solution refers to.
All of it comes from the city package (`areas`, `crossings`, `abroad`); a package without them looks as before.

- **Forest** around a project: darker ground, scrub at its edge, low trees (2.2 to 3.3 m, mostly pointed), so a
  forest never hides a building. The trees stand on a lattice fixed in the world: the same after every load, and
  one tree where two forests overlap. From afar the ground alone says "forest".
- **Water** around a solution folder, as wide as the layout made it, with a bank and shallows. It lies still and
  mirrors the sky at a flat angle, which changes with the camera only.
- **Mountains** on three sides, the **coast** and the sea in the south. The chain has high stretches and low
  ones, and a gap at every border crossing.
- **Roads and bridges.** A dependency between two projects of one folder is a road through the forest; between
  two folders it is a bridge, as wide as the dependency is strong, with low walls and a lamp at each head. The
  only, weak dependency between two folders is a ferry: a boat at rest and a dashed line. `InternalsVisibleTo` is
  a narrow footbridge of planks with a gate. A way against the flow has yellow stripes and a warning triangle at
  both ends, a way inside a cycle crossed red stripes and a red diamond. Cars stand on roads and bridges and face
  the project that is used.
- **Harbour.** South of the coast: a warehouse per package many types depend on, a stack of containers for the
  others. A package in more than one version has an orange band and ridge, or an orange container on top.
- **Neighbour countries** lie in fog behind the mountains, with the name of their folder on a sign. A project
  outside the solution is a city in fog (the same grey blocks for all, because nothing is known about them), a
  ruin if its file is missing, outlines if nobody checked.
- **Border crossings.** A pass through the mountains with a booth. Open: the barrier is up. Closed (the file is
  missing, a reference does not resolve): the barrier is down, with a warning triangle and a red lamp.
- **Not analysed.** Fog lies over the lot of a project that could not be analysed.
- **Pointer.** Hover names a road, a bridge, a package or a crossing. A click shows its card next to the pointer:
  who depends on whom and in how many places, the versions of a package, the reason of a closed crossing first.
  A click on a package, a crossing or a country also selects the cities whose projects use it; the model knows
  the use per project, so the cities are selected, not types. The card goes with the next press or key. None of
  this is a node: `pick`, the search, the path bar and the selection card work as before
  (`CityRenderer.pickFeature`, `src/ui/land-text.ts`).
- **Camera and maps.** The camera may go over the harbour and the countries. "Whole land" frames the land as
  before; the map from above shows abroad at its edge. The mini map stays with the land and hints at forest and
  water.
- **Times of day.** At night the water is dark, bridges and the quay have a few lamps, the mountains step back.
  While a lens asks, the landscape is a dark shape; what is wrong (against the flow, a closed crossing) keeps
  part of its colour.
- **Graphics levels.** Level 1 draws areas in plain colours with plain edges: no trees, lamps, walls, halls or
  fog; a package is its lot in its colour, a closed crossing a red and white bar. From level 2 on everything.
- **Cost.** Three draw calls for surfaces, solid shapes and fog; trees and cars are instances per cell like those
  of the city. With 20 000 buildings on an entry-level integrated graphics chip a frame costs about 1.3 ms more
  in the overview and about 1.1 ms more close up; most of it is the ground, which is painted in layers.
- **Legend.** The legend line names forest, water and bridge and whatever is wrong; the city key has the sections
  "Landscape", "Roads and bridges" and "Abroad" with every form this city shows and how many there are, in the
  words of `core`. "No bridge: the two folders do not depend on each other" stands there only when the layout
  placed every crossing (`crossingsComplete`); "approximate" where the references were read from the project
  files (`src/ui/land-key.ts`).

## Window page

The page the server serves at `/`: the renderer, the WebSocket bridge and the cockpit around the city: a location
bar with history, path bar, lens chip, search and data state; a bar of areas at the left edge with one panel next to
it; filter bar; selection card; legend; the sign under the pointer. The city is drawn in the free rectangle the bars,
the panel and the code leave.

```
src/bridge/access.ts      the token of the window: from a one-time code or the address, which it cleans at once, else
                          from the sessionStorage of the tab; checked against the server; no DOM
src/app/window-access.ts  the start of the page: the window with its token, or the notice of a tab without one
src/bridge/websocket.ts   WebSocketBridge: hello on every (re)connect, reconnects after a drop; tells a server that
                          is gone (ended, or started again with a new token) from a short drop
src/app/server-lost.ts    what the window says then, and what to do; no DOM
src/app/view-app.ts       ViewApp: scene, selection, acks, user priority, leading view; no DOM, tested in Node
src/app/view-app/         its parts, each owning its state (core, navigation, scenes, reports, messages, walks, painter, …);
                          host.ts and wiring.ts connect them, view-app.ts only forwards
src/app/first-start.ts    what happens by itself after opening: building land, build-up, first flight; no DOM
src/app/browser-env.ts    what the first start needs from the browser: memory, motion preference, visibility
src/app/appearance.ts     light and dark mode: setting, system, cookie, what the switch says; no DOM
src/app/graphics.ts       graphics level: setting, cookies, what the switch and the commands say; no DOM
src/app/agents.ts         which agents are connected and whether they work (20 s after a scene); no DOM
src/app/window.ts         shell: starts the parts of the window in the order of the page
src/app/window/           the parts of the window (panels, card, legend, map, input …); they share their
                          state through `WindowContext` (`window/context.ts`); they draw the interface
                          and pass pointer and key input to ViewApp
src/ui/search.ts          search index over the city package, ranking, commands          ┐
src/ui/history.ts         back and forward over whole views (selection, lens, focus)    │ no DOM,
src/ui/places.ts          path bar, children and siblings, card of a place, data state  │ tested in Node
src/ui/panels.ts          filter bar, legend, list, the question for the agent          │
src/ui/cockpit.ts         size stages, zones and free rectangle, areas of the bar,      │
                          lens catalog, the open panel, the order of F6                 ┘
src/app/floors.ts         opened building: members as a stack of floors, colours by lens, names (no DOM)
src/app/member-arcs.ts    relations of one member: arcs from its floor, roles, labels (no DOM)
src/ui/code.ts            code panel: members as floors, reading line, search, anchor (no DOM)
src/ui/highlight.ts       Shiki, loaded on first use, tokenizing in chunks
src/ui/code-panel.ts      the code panel (DOM)
src/ui/bookmarks.ts       bookmarks: names, matching, place, description (no DOM)
src/ui/minimap.ts         mini map: place of the land, areas and colours, points, click and drag, room (no DOM)
src/ui/minimap-panel.ts   the mini map (DOM): paints the land once, the field of view per camera movement
src/ui/search-box.ts      the search palette (DOM)
src/ui/dom.ts             element helpers and popup menus (DOM)
window/index.html         page; `pnpm --filter @codecivitas/view bundle` writes it to dist/window/ (base /view/)
third-party-licenses.ts   build plugin: writes dist/window/THIRD_PARTY_LICENSES.txt (bundled packages, upstream
                          grammars and themes, license texts); fails on a license outside the allow list
```

- **Search** (`Ctrl+K` or `/`) finds projects, namespaces and types by name, in the view, without asking the
  server (members come from the server a moment later, `InvoiceService.Issue` narrows to a type): exact name, then prefix, initials (`IS` → InvoiceService), a word in the name, any part of it, the place.
  More words narrow the place ("billing invoice"). `>` lists only commands. 100,000 types: under 25 ms per query,
  the index is built once in about 80 ms while the browser is idle.
- **Copy as diagram** (on the selection card and in the search) copies the selection with its direct neighbours,
  under the lens Path the way shown, and without a selection the projects, as a Mermaid flowchart in a Markdown
  block, ready for a pull request or a document. Arrows point from the dependant to its dependency, dotted ones are
  uncertain; boxes by project and namespace; at most 40 boxes, the rest drawn together or counted as "… n more".
- **Path bar**: every place is a button; `›` opens the other parts of the place before it. Long paths fold the
  middle into `… `; a namespace named like its project (its root namespace) is shown once.
- **Back and forward** (`Alt+←`, `Alt+→`, `Backspace`) remember whole views: selection, lens and focus settings.
  Scenes from the agent are views as well.
- **Cockpit**: a bar of areas at the left edge (at the bottom, as tabs, below 640 px) with one panel at a time:
  *Lenses* (the catalog, each lens with its question; the settings of the active one: direction, steps, kinds,
  dimmed or hidden; the whole legend and the city key), *Places* (the to-do list, bookmarks, recent views, map and mini map),
  *List* (`L`), *Tours* (the first flight), the agent (orders and local notes, the question for the chat, its
  suggestion and marks, notes no longer needed) and
  *Settings* (appearance, graphics, data, keys). The bar counts rows, the station of the flight and what comes from
  the agent, open orders included, and open to-dos at *Places*. `P` opens and closes the last panel, `F6` walks city, location bar, bar, panel, selection and code; in
  the bar the arrow keys move. From 1200 px the panel is docked; below it is fleeting (a click into the city closes
  it, unless pinned); below 640 px panel, code and selection share a sheet from below. A panel never changes the
  scene; it is reported to the server, and `look` names it. The width of the panel can be dragged.
- **Lens chip** in the location bar: the active lens with its question; the digits `0` to `9` and `Shift+1` to
  `Shift+5` choose a lens, `R` switches relations on and off (see [Keys](#keys)).
  On the right the data state: "analysis running", "loaded 2 min ago", "1 project not analysed".
- **Filter bar** (relations lens only): what is shown and why. Restrictions have an `×`; counts only inform.
- **Selection card**: a type with exact figures from the server (`details`), derived values marked with their
  source; a project or namespace with its figures from the city package and its tallest buildings. Several
  selected (`Ctrl`+click): the list of them. *Ask <agent>* (the name of the agent connected: Claude, Codex, OpenCode …; *Ask your agent* while none is known)
  opens the question as an editable browser annotation in the Codex desktop app. The current selection card anchors
  the annotation. If the Browser Annotation API is unavailable or declines the request, an editable dialog opens at
  the bottom of the view. **Copy** puts the current text on the clipboard for use in Chrome, Firefox and other hosts.
- **Code panel** (`C`, double click on a building, *Code* in the card, a member in the search): the source text
  of the type next to the city, with line numbers and syntax colours (Shiki, core build with the JavaScript regex
  engine; loaded on first use, about 70 kB gzip with C#). On the left the members of the file in source order, the
  floors of the building; the one being read is marked here and in the card. Clicking a member moves the code
  there without asking the server. `Ctrl+F` searches (smart case, `Enter` / `Shift+Enter`), *Copy* copies the
  highlighted member, the path copies `path:line`, *VS Code* opens the file at the line: the line opened while the
  text stands where the panel put it (also in a short file that cannot scroll it a third down), the reading line once
  the user scrolled (`shownLine`). Partial types switch files
  at the top. A dashed line anchors the panel to its building; the city narrows to the free part of the window,
  so the building stays in view. The edge of the panel drags to another width (remembered).
  Above the text a bar of two lines names the callers and callees of the member being read (*Called by*, *Calls*,
  with their number), most frequent first; a click opens that member. It appears when the model has relations
  between members (`memberEdges`) and keeps its height while scrolling, so the reading line does not move. A
  highlighted member counts as being read while its first line is in view, also when a short type cannot scroll it
  a third down.
  Long types are coloured in chunks of 120 lines with a pause in between; plain text shows at once.
- **Floors** (the opened building): the building whose code is open comes apart into floors, one per
  member, in source order from the top, each as thick as its lines. Only member lines count; blank lines and
  comments between members are no floors. By day a floor shows whether its member is public; in the relations
  lens which floors have relations. The floor being read carries a frame and the anchor line of the panel ends
  there; scrolling the code moves it. The pointer names a floor, a click goes to its member in the code.
  - Thin floors: none is thinner than 2.5 % of the height. Thin ones are raised to that; if they would take more
    than 40 % of the height, neighbouring thin floors are merged into slabs of several members (a type with 200
    one-line members becomes about 16 slabs). A click on such a slab goes to its first member.
  - Partial types: all files are one stack with a wider gap between files; the file the panel shows in full
    colour, the others pale. A click on a pale floor opens its file. Members without known lines come last, pale.
  - The camera: opening a building (double click, `C`, *Code*, a member in the search) frames it from the side,
    turned if neighbours stand in the way. With the code of a type open, the selection card leaves out its member
    list: the panel next to it lists the same members, and the card would cover the building.
  - Relations from a floor: with the relations lens on and the opened building selected (or nothing selected),
    the arcs are those of the member being read and start at its floor; the far ends are named after the member
    there. One arc per building, direction and kind. Relations to members of the same type are no arcs: those
    floors are warm (the member uses them) or cool (they use it). A click on a far end opens the member there, its
    building becomes the selection, and `Esc` leads back along that way, one member per press, before it closes
    the code. Without relations between members in the model the arcs stay those of the type. The list (`L`)
    names the members behind the arcs.
  - On the map from above there are no floors: the building is shown closed and the anchor ends at its roof.
    What is open stays as it is, and the floors are back with the city.
  - Back and forward remember the member that was open in a view. Reading on to another member is no step.
- **Bookmarks** (`B`, `★` in the header): save the current view under a name (selection, lens, focus; without
  selection the district or city in the middle of the view). They appear first in the search and in the `★` menu;
  a pick goes there like back and forward do. Deleting is a command (`>delete`). The server keeps them per solution,
  so they outlast the browser and its port; the agent sees their names in `look` and can show one.
- **List** (`L`): the relations of the focus (name, direction, kind, places in the code, steps, via) or what the
  selection contains; every column sorts, a row flies there. Wherever types are listed, the column *Building* names
  their building form ("warehouse", "house (guessed)").
- **Sign under the pointer**: every place names itself at once, with what it is: "InvoiceRepository · warehouse",
  "Shop.Web · project". It shows the full name, also where the sign on the roof is cut short. It gives way to the
  name of a floor over an opened building and hides while the city moves under the pointer.
- **Map from above** (`M`, *Map* bottom left): the city as a plan, north up, with the current lens. Drag moves,
  the wheel zooms towards the pointer, `W A S D` and the arrows move; turning and tilting are off (right drag,
  `Q`/`E`, `PageUp`/`PageDown`). Click selects, double click opens, `F`, `Home`, the search and the path bar frame from above. `M`
  again leads back over the place the map showed last, with the tilt and compass direction of before; if tall
  buildings would stand in the way there, the view tilts steeper until it looks over them. A camera request from
  the agent and the first flight lead back into the city too; a scene without a camera stays on the map, and `look`
  tells the agent that the map is on. Back and forward remember per view whether it was seen as city or as map;
  switching is not a step of its own. A bookmark keeps whichever is on.
- **Mini map** (*Mini map* bottom left, remembered in the cookie `codecivitas_minimap`): the whole land with
  cities and districts in the colours of the lens (by day the colour of the city, at night the same on dark
  ground, at dusk dark with the districts glowing that hold related buildings), water along the border of every region and free building land in green, as
  in the city (`drawWater`, `drawGreens`), the field of view as an outline on the ground, the selection as a dot and
  the marks of the agent as diamonds. A click flies there; dragging the field of view moves the view. It sits above
  the legend and gives way: hidden on the map from above, in windows up to 760 px wide or lower than 420 px, next
  to the code panel when that takes the lower half (up to 1100 px), with the list in low windows and with the
  subtitles of the first flight in windows up to 1180 px; smaller up to 1100 px width. The picture of the land is
  painted once per city and lens (100,000 types: about 5 ms), a camera movement only redraws the outline (about
  0.01 ms). Moving the view with it counts as user activity, like dragging.
- **Compass** (bottom left): stays visible with or without the mini map and turns its north needle with the 3D camera.
  The map from above and the 2D fallback are north up. It reads `viewAzimuth()` from the renderer and adds no scene or
  protocol state.
- **Appearance** (light and dark mode): one setting with three steps, *Auto*, *Light*, *Dark*. Auto follows
  `prefers-color-scheme`, also while the window is open. The small switch at the end of the header shows what
  applies now (sun or moon) and says *Auto* while the system decides; it opens a menu with the three steps. The
  search has the same as commands ("Appearance: Auto (dark now)", "Appearance: Light", "Appearance: Dark"). There
  is no key for it. The choice is kept in the cookie `codecivitas_appearance`. Interface and city always change
  together: the class `dark` on the root element switches the colours of the interface (one set of variables for
  dark mode and for the relations lens of light mode, a deeper one for the lens in dark mode), `ViewApp.setAppearance`
  the city, both over 0.26 s, or at once with reduced motion. A few lines in the head of the page read the
  cookie and the media query before anything is painted, so a dark window never flashes light. The scene does not
  know the appearance, and neither does the agent.
- **Graphics**: one setting, *Auto* (the default) or one of five levels, *1 · Lowest* to *5 · Highest*; level 3
  is the look before there were levels. The switch next to the one for the appearance shows what applies ("Auto ·
  4", or "3") and opens a menu with the six choices; the search has them as commands ("Graphics: Auto (4 now)",
  "Graphics: 3 · Medium"). There is no key for it. The choice is kept in the cookie `codecivitas_graphics`, the
  level Auto found in `codecivitas_graphics_auto`, so the next window starts where this one ended; the renderer
  gets both before its first frame, so nothing jumps after loading. The scene does not know the level, and
  neither does the agent.
- **Legend**: one line, changes with the lens; every colour comes with a word. In the overview it also says what
  the townscape means: "park: free building land", "windows: one row per 15 lines", "door: public", "people: how
  much other code uses it", "cars: dependencies between projects", "gravel: removed type" (only where there is one).
  At night the line starts what it says about the townscape with "lit windows: referenced by other types", and the
  samples have the colours of the night.
  An entry that does not fit the line is left out whole. *City key* at its end opens the whole list (`cityKey`):
  every building form of this city with its word, what it means, how to tell it apart and how many there are, then
  windows and doors, ground and life, and what lies beyond the land (the airport). `Esc` or a click elsewhere
  closes it.
- A scene is confirmed once the camera has arrived and, for the relations lens, the arcs are there (at most 3 s).
- An LLM scene less than 3 s after a user input becomes a suggestion with *Show* and *Dismiss*.
- Mouse: click selects (on a collapsed arc end it opens that end), `Ctrl`+click adds or removes, double click opens a
  building (frames it from the side and shows its code and floors), a click on a floor goes to its member, a click on
  the far end of an arc from a floor opens the member there. Every key is listed under [Keys](#keys).
- Driving (`render/drive.ts`): `W A S D` or the arrow keys move over the ground, `Q`/`E` turn around the centre of
  the view, `PageUp`/`PageDown` tilt it (up towards the horizon, down towards the ground; the letters stay free),
  `Shift` is faster (three times for driving, twice for turning and tilting). The speed follows the height (fast over the whole land, slow between
  buildings); a tap moves a little, a released key glides out. Keys go by position, so they work the same on
  QWERTZ and AZERTY. Arrows and the page keys inside the code panel, the list or a menu keep their own meaning. Driving counts as
  user activity, like dragging.
- A view that does not lead suspends its renderer; clicking it makes it lead, and the server sends it the
  current scene.

Hooks in `ViewApp` for the interface: `select(index, { fly, toggle, via })`, `setSelection(ids)`,
`setFocus(focus)`, `restoreView(view)`, `relationsInfo` (with `incoming` and `outgoing`) and `loadedAt`; for the map `setMapView(on)`, `toggleMapView()`, `mapView` and
`lensPaint` (what the lens paints, with a version and with `night`, for the mini map); for light and dark mode
`appearance`, `setAppearance(appearance)` and the option `appearance` for the start; the graphics level goes from
the window straight to the renderer (`GraphicsControl` in `app/graphics.ts`, `renderer.setDetail`); for the code panel `openCode(id, { line, file })`,
`noteOpen(id, line)`, `requestDetails(id)`, `findMembers(query)` and `requestMemberRelations(id)` (answer as a
`memberRelations` event). Older source and member answers are dropped. For the opened building: `floors` (the
stack and what the legend needs), `noteReading(memberId)` (the mark follows the panel at once), `hoverFloor(slab)`,
`floorAt(slab)`, `floorTitle(slab)`, `readingHeight` (where the anchor ends), `relatedAt(index)` (the member at the
far end of an arc from a floor), `memberFocusRelations`, `frameOpened(index)` and `relationsInfo.member`.

## Keys

Every key of the window, by where the focus is. The keys of the window do nothing while the focus is in a text field
or in a list box (only `Esc` gets through there), and nothing while the search palette is open; a letter works with
and without `Shift`. While the first flight runs, the first key only ends the flight (`Shift`, `Ctrl`, `Alt`, `Tab` and
`V` excepted). *Settings › Keys* in the window lists the most important ones. On a Mac, `Cmd` works wherever `Ctrl` is
named.

*Settings › Keys › Single-key shortcuts* (on by default) switches off every shortcut that is a single letter, digit or
sign (WCAG 2.1.4): the keys of the window, `/`, `W A S D Q E` (the arrows still drive), `V` and `G`. Keys with `Ctrl`,
`Alt` or `Cmd`, `Esc`, the arrows, `Home`, `Backspace`, `PageUp`/`PageDown`, `Enter`, `Space` and `F6` stay. While
they are off, buttons and their tooltips name no single key (`Ctrl K` and the arrows stay); this list still names every
key. Any key still ends the first flight. The choice is kept in the cookie `codecivitas_single_keys`.

### City and window

| Key | What it does |
|---|---|
| `Ctrl+K`, `/` | open the search palette (`>` in it lists only commands) |
| `1` … `9`, `0` | lens: `1` Overview, `2` Relations, `3` Complexity, `4` Layers, `5` Path, `6` Impact, `7` Architecture, `8` Hotspots, `9` Changes, `0` Unused |
| `Shift+1` … `Shift+5` | lens: Domain, Health, Security, Effects, Wiring (by the key's place; on a layout where that key types a digit, the digit's lens stays) |
| `R` | relations lens on, or back to the overview |
| `F` | frame the selection (in the lens Path: every station of the way shown) |
| `Enter` | frame the selection, while the city has the focus |
| `Home` | the whole land; in the code, a panel, the card, a list or a menu `Home` stays theirs (to the start) |
| `Alt+←`, `Alt+→` | back, forward |
| `Backspace` | back; in the code, a panel, the card, a list or a menu it stays theirs |
| `I` | the first flight again |
| `C` | code panel of the selected building, open or close |
| `L` | the list, open or close |
| `O` | panel *Structure*, open (with the focus in its tree) or close |
| `P` | open or close the last panel |
| `B` | save this view as a bookmark |
| `T` | put the selected building on the to-do list |
| `M` | map from above, on or off |
| `Z` | build mode on or off |
| `Ctrl+;` (`Ctrl+Ü` on a German keyboard) | the search field of the panel *Structure*, which opens for it |
| `Ctrl+F` | the search of the code panel while it is open (else the browser's own) |
| `F6`, `Shift+F6` | next or previous zone: city, location bar, bar of areas, panel, selection, code; also from a text field |
| `Tab` | the next control, as on any page; from then on the city and the code show a focus ring, until the next click |
| `V` | sound on or off for what runs: the first flight, the interface guide or a tour; also from the tour bar, the guide's card or a panel, not from a text field or the tree of *Structure* |
| `G` | while the interface guide is open: to its card |
| `Esc` | one step back (see below) |

`Esc` takes one step back, in this order: a menu or popup closes; the explanation of a runtime call closes; in the
build mode it steps out (below); a panel floating over the city closes; with the code open it goes back along the
relations that were followed, one member per press, and then closes the code; the selection is cleared; a docked
panel closes. While the card of a road or a package shows, any key closes it, and `Esc` does nothing else.

### Driving

| Key | What it does |
|---|---|
| `W A S D`, arrow keys | move over the ground |
| `Q`, `E` | turn around the centre of the view |
| `PageUp`, `PageDown` | tilt: up towards the horizon, down towards the ground |
| `Shift` held | faster |

The keys go by their place, so they lie under the same fingers on QWERTZ and AZERTY. Arrows and page keys keep their
own meaning inside a panel or a menu. On the map from above, turning and tilting are off; the 2D map only moves.
During a tour `←` and `→` step through the stations; `A` and `D` still drive.

### Tour bar

While a tour bar shows, without `Shift`, `Ctrl` or `Alt`, and not in a text field, a menu or a panel:

| Key | What it does |
|---|---|
| `Space` | pause or resume; an ended tour plays again (on a button, `Space` stays the button's) |
| `←`, `→` | previous or next station (not when the tour has ended) |
| `Esc` | leave the presentation; else end the tour; else close the bar of an ended tour |

In the question field of the bar, `Enter` asks and `Esc` empties the field and leaves it; the tour goes on.

### Build mode

| Key | What it does |
|---|---|
| `Ctrl+Z` | undo |
| `Ctrl+Y`, `Ctrl+Shift+Z` | redo |
| `Esc` | while a building is dragged: cancel the drag only. Else, one at a time: stop choosing a building to swap with or a lot to move to, drop the question whether to make a proposal for another district, drop the question being asked (reset, survey anew), leave the build mode |

### Search palette

| Key | What it does |
|---|---|
| `↓`, `↑` | the next or previous entry |
| `Enter` | go there, or run the command |
| `Esc` | close |
| `Tab` | nothing: the focus stays in the field |

### Code panel

| Key | What it does |
|---|---|
| `Ctrl+F` | to the search field of the panel |
| `Enter`, `Shift+Enter` | in the search field: next or previous hit |
| `Esc` | in the search field: empty it; when it is empty, back to the text |
| arrow and page keys | scroll the code |

`Esc` in the text is the window's: back along the relations that were followed, then close the code.

### Panel Structure

The tree of the solution (`O`). In the tree, every key stays there except `Tab`, `F6`, `Esc` and shortcuts with `Ctrl`,
`Alt` or `Cmd`, which go to the window.

| Key | What it does |
|---|---|
| `↓`, `↑` | next or previous row |
| `Home`, `End` | first or last row |
| `PageDown`, `PageUp` | a page of rows further or back |
| `→` | open the row; when it is open, to its first child |
| `←` | close the row; when it is closed, to its parent |
| `Enter` | select and fly there; a folder opens or closes |
| `Space` | select without flying; a folder opens or closes |
| `Ctrl+Space` | add to the selection or take away from it |
| `*` | open all rows beside this one |
| `Shift+F10`, context menu key | the menu of the row |
| letters and digits | jump to the next row whose name starts with what was typed |
| `Ctrl+;` (`Ctrl+Ü`) | from anywhere in the panel: to the search field |

In the search field: `↓` goes into the tree, `Enter` to the first hit, `Esc` empties the field.

### Bar of areas

The bar at the left edge is one stop of `Tab`.

| Key | What it does |
|---|---|
| arrow keys | the next or previous button (round at the ends) |
| `Home`, `End` | the first or last button |
| `Enter`, `Space` | open or close that area's panel |

### Lists

The panel *List* with every lens list, the members in a building's card and the members beside the code are one stop
of `Tab` each. `Tab` leaves the list; coming back lands on the row you were on (in the card and beside the code: the
member being read). Inside a list these keys stay the list's; letters, `Backspace` and `Esc` remain the window's.

| Key | What it does |
|---|---|
| `↓`, `↑` | the next or previous row |
| `Home`, `End` | the first or last row |
| `PageDown`, `PageUp` | a page of rows further or back |
| `Enter`, `Space` | the same as a click on the row |

### Groups of choices

A group of choices (in the settings, the filters, the card, the postcard, the tour editor) is one stop of `Tab`: the
chosen one, else the first.

| Key | What it does |
|---|---|
| `←` `→` `↑` `↓` | the next or previous choice, chosen at once (round at the ends) |

### Width grips

The grips between the city and the panel and between the city and the code are separators you can reach with `Tab`.
The width is kept as after a drag with the mouse.

| Key | What it does |
|---|---|
| `←`, `→` | move the grip by 10 px (with `Shift`: 50 px) |
| `Home`, `End` | the least and the greatest width of the pane |

### Menus and popups

| Key | What it does |
|---|---|
| `↓`, `↑` | the next or previous entry of a menu |
| `Esc` | close; a menu gives the focus back to its button |

### Interface guide

| Key | What it does |
|---|---|
| `G` | from anywhere outside a text field: to the guide's card |
| `←`, `→` | in the card: previous or next step |
| `Esc` | in the card: to the city |

### Forms and dialogs

| Where | Keys |
|---|---|
| Bookmark (`B`) | `Enter` saves, `Esc` closes |
| Note in the card | `Enter` sends, `Shift+Enter` starts a new line, `Esc` closes |
| To-do (`T`) | `Enter` saves, `Esc` closes |
| Rename…, Move to… (in the card and on a floor) | `Enter` makes the draft, `Esc` closes |
| Coverage file in the panel *Lenses* | `Enter` uses the path |
| Question for the agent | `Esc` closes; keys stay in the dialog |
| Postcard | `Esc` closes; `Tab` stays in the dialog |
| Start check | `Esc` is *Later* (or *Close*) |
| Editing a file | `Ctrl+S` saves; `Ctrl+F` searches in the file, `Ctrl+Z` undoes, `Ctrl+Y` or `Ctrl+Shift+Z` redoes; `Esc` closes the search first, then the dialog; `Tab` leaves the text |

## First start

From the open window to the standing city (`first-start.ts`):

1. **Building land.** The lots carry the project names, the camera turns slowly, the bar says "analysis running".
   A progress value appears only if the server reports one.
2. **The model arrives.** Buildings grow city by city from the south (what everything depends on) to the north, in
   about 4.5 s whatever the size. The same model written again does not grow again; only new buildings rise.
3. **First flight**, about 20 s: the size of the code base, its largest district, its most central building.
   Cities and buildings are counted from the city package, lines of code and the most central type come from
   `model.status.facts`. The flight ends in the overview.
4. **Where next.** When the flight ends, finished or skipped, a card offers *Search*, *Show relations* and *Ask
   <agent>* (opens an editable example question), with a line on mouse and keys. It goes with the next input elsewhere or a
   scene from the agent and shows once ever (cookie `codecivitas_welcomed`); not if the agent took over the flight.

Rules:

- Any input (click, wheel, key) ends the turning and the flight. A click or key that skipped the flight does
  nothing else. If the user acted less than 3 s before the flight is due, it does not start; a hint offers it.
- A scene from the agent ends the flight and is applied and confirmed. The flight is no user input.
- The flight runs once per solution, remembered as a short hash in the cookie `codecivitas_seen`. On the next
  start the city stands at once. `I` repeats the flight.
- Reduced motion (Settings → Motion: "Off", or "Like the system" where the system asks for less motion; on by
  default): no growing, no turning, each station of the flight as a short cross-fade with its subtitle.
- A hidden tab gets no animation frames. Growth ends on a timer, flights have a time limit, and the first flight
  waits until the page is visible.

`app.firstStart` exposes `phase`, `analysis`, `caption`, `hint`, `welcome` and `timings` (model arrival to standing city);
the shell only renders them. In the console: `__codecivitas.app.firstStart.timings`.

## Relations lens

```
src/app/relations.ts         what to ask for, and how the answer becomes states, colours, arcs and labels
src/app/relations-probe.ts   measures click to focus, lens change and idle frames in a running view
```

- **What is shown.** Overview: the main connections between cities as ink, dark by day and light at night
  (`arcInk`). Relations lens without a
  selection: the same connections at dusk, in the colour of their strongest kind. With a selection: the arcs of
  the focus; the rest is dimmed or, with `rest: "isolate"`, its buildings are hidden.
- **During the build-up.** While the buildings rise, the arcs wait and fade in once the city stands, so no arc
  hangs above a building that is still growing.
- **Colour.** Arcs carry the kind (`ARC_KIND_COLORS`, five colours that stay apart for colour-blind viewers).
  Buildings carry the direction (`RELATION_COLORS`): warm = the focus depends on it, cool = it uses the focus,
  darker from the second hop on. A district or city that stands for collapsed ends has the colour on its plate.
  `relationLegend()` returns all of it for a legend.
- **Collapsing.** Far ends start at the level of the coarsest selected node. With more than 60 arcs the view asks
  again one level coarser (building, district, city). A collapsed end is labelled with its count
  ("12 callers in Web"); a click opens it.
- **One arc per pair.** Between two buildings every kind is a line of its own. If an end is a district or a city,
  the kinds of a pair are merged into one arc per direction, in the colour of the kind with the most code
  locations. At most 110 arcs are drawn, the nearest and strongest; the report then says `truncated`.
- **Labels.** The focus, the collapsed ends and up to 30 related buildings are named, in the colour of their role.

`await __codecivitas.measureRelations()` in the console of the window prints the timings. Frame times only count
in a visible window; browsers throttle hidden ones. A time ends with a frame the renderer drew (its frame counter moved
on); a wait that ran out is counted as a timeout (`focusTimeouts`, `lensTimeouts`) and left out of the medians, which are
null when nothing came in time.

## Lens Unused

```
src/app/unused.ts            the lens: stage 1 from type relations, and the hand-over to stage 2
src/app/unused-verdict.ts    stage 2: colours, legend, filters, list, card, floors, "why is it alive"
```

The lens has two stages, and the model decides which one is on screen (`unusedStage(city)`): with an analysis of
use in the model (`hasUsage(city)`, see `docs/contracts.md`) it shows that verdict, stage 2; without one it shows
stage 1. Everything outside `unused.ts` calls the same functions for both (`paintUnused`, `unusedLegend`,
`unusedRows`, `unusedCard`, `unusedChips`, `unusedSwitches`, `unusedNotes`).

### Stage 1: a fact from type relations

Stage 1 shows a fact: types no other type of the solution refers to. The approximation is in `core`
(`approximateUnused`); the view only paints it. It never says "dead" or "likely".

- **What is shown.** The city turns to dusk and everything else is dimmed. A type without incoming relations glows
  in `#ff6b5b`; a public one is lighter (`#ffb3a7`) and carries `NodeState.Hatched`, since code outside the
  solution may use it. Entry points, request handlers, tests and generated code are dimmed: nothing refers to them
  by design.
- **Legend, list, card.** The legend says what the colours mean, that the source is type relations only, and how
  many projects were not analysed. The list (`L`) holds the types without incoming relations, largest first, with
  their lines. The selection card has one line why a building glows or not ("Used by 4 types.").
- **Filter.** *Public types* in the Lenses panel hides public ones (they are dimmed, out of the list and the legend);
  the filter bar then shows "public types hidden" with an `×`. A setting of the view, not part of the scene.
- **Not here.** Islands (types that only refer to each other) need stage 2; the Lenses panel says so. The hatching is not
  drawn by the renderer yet; the legend already shows it.

### Stage 2: the verdict of the analysis

The verdict comes with the city package (`usage`, `usageWhy`, `usageInfo`), so lens, list and card need no round
trip; only "why is it alive" comes from the server, with the details of a type. The view adds nothing to it: its
words are "likely", "possible" and "candidate", and legend, Lenses panel and list name the source and say
"candidates, not proof".

- **What is shown.** Dusk, everything else dimmed.

  | State | Colour | Sign beside the colour |
  |---|---|---|
  | likely unused | `#ff6b5b` | full colour |
  | possibly unused (a doubt speaks against it) | `#ffb3a7` | `NodeState.Hatched` |
  | used by tests only | `#f2c14e` | hatched too when only possible |
  | kept on purpose (keep note, held by kept code, kept by the user) | `#7fb6d9` | calm: coloured, not glowing |
  | used type with unused members | dimmed | the card gives the number; level *Members* shows them in `#d99a8f` |
  | used, root, not judged | dimmed | the legend says what is not judged and why |

- **Reasons and doubts.** One sentence per code, from `core` (`USAGE_REASON_TEXT`, `USAGE_DOUBT_TEXT`), the same in
  the card, the list (short form) and `look`. A code this version does not know gets no sentence.
- **List** (`L`). Columns Name, Where, Level, Confidence, Why, Doubts, Lines, Note; likely before possible before
  kept, then by lines. The head is the total of what the filters leave: "37 candidates · about 1,840 lines · 4
  kept". A type of an island says "island of 3" in *Why*. A row of a member flies to its type, opens the building
  and the code at the member.
- **Filters** (`UnusedFilter`, in the Lenses panel and the command palette; the filter bar shows the ones that are
  set, each with an `×`): *Likely only*, *Types and members / Types / Members*, *Hide tests*, *Show kept*. Settings
  of the view, not part of the scene.
- **Card.** The verdict first ("Likely unused: nothing speaks against it."), then a line per reason and doubt, the island with the
  names of the others, a keep note with its wording, and for a used type the number and names of its unused
  members. The member list of the card marks each judged member.
- **Why is it alive?** For a used type the card shows the way from the nearest root as a row of names
  (`TypeDetails.alive`, computed in `core`): "Reached from a root (an entry point): Program → OrderService →
  PriceTable". A click on a name goes to that type; *Show the way* selects the whole way in the lens Relations
  (`aliveInfo`), so the arcs between its steps are on screen.
- **Floors.** In an opened building the floors of judged members take the colour of their verdict
  (`floorVerdicts`, `paintFloors` with `verdicts`), the others stay neutral; the legend names only the marks the
  building shows. `CutSlab.hatched` is set for a possible member and drawn as the hatching of a hatched building.
- **Kept by the user.** Local notes and keep orders whose line is already in the file count as kept before the next
  model confirms them (`keptByUser` in `core`, `ViewApp.keptElsewhere`).

## Code notes and orders

```
src/app/notes.ts             what the card says about notes and orders, the line a note becomes, rows of the panel
```

- **In the card** of a type: *Keep…* in the lens Unused, *Note…* elsewhere. The form asks for the kind (*Keep*,
  *Caution*) and one sentence why, and shows the line it becomes in the spelling the analyser named in the model.
  *Send to <agent>* makes an order on the server and copies one short sentence for the chat; *Copy line* is for
  writing it yourself; *Local note* keeps it outside the code, for this user only. `Enter` sends, `Esc` closes.
  Without a spelling in the model only the local note is offered.
- **What the card names:** notes the analyser found on the type, local notes and orders with their state, each
  local note and order with an `×`.
- **Panel of the agent:** orders (open ones first, state in words: "waiting for Codex", "line found in the file, not
  yet analysed", "confirmed by the analysis", "not seen yet in the file"), local notes, and keep notes no longer
  needed with *Remove…*. The bar counts open orders with the marks.

## Zoning in the card

The card of a building says who chose its kind and place: "Building: post office, set by you", or, in the agent's
colour with ✦, "Building: customs gate, suggested by <agent>: <reason>". Buildings whose form the agent suggested are
drawn with pale details like other guesses.

**Planning line.** The legend shows one line about the city planning by the agent (`ui/planning-line.ts`, from
`ModelStatus.planning`). While nothing is planned: "The city is not planned yet (about 99,000 tokens). Ask <agent> to
plan it." While the agent plans: "<agent> is planning the city: 340 of 1,200 types" (districts first). When it stopped
halfway: "3 types not planned yet …". When all is planned: nothing. The tooltip gives the cost. The agent's name
comes from `hello.agent`, else "your agent". Text is set with `textContent` only.

**Proposals.** The card of a building offers Remove…, Rename… and Move to…: the server previews the change,
and the card shows what the model says apart from what the preview estimates. The panel Agent lists drafts, orders
and their acceptance; proposals of the agent are marked ✦ "suggested by …". In the build mode a swap across a
district border offers a proposal to move the class instead. Logic in `src/app/proposals.ts` (no DOM).

**Floors in the card.** When a building is opened and a floor is read, the card shows a "Floor" section with
Remove…, Rename… and Move to… (`ui/floor-proposals.ts`); Move to… suggests types from the member's relations. The
draft preview lists model facts (callers, overrides, implementations) apart from estimates; ordering works as for
types. The window message of an accepted proposal also names types that changed only in lines. The section is part
of the card: `FloorProposals` adds to the key of the card (the floor being read, the open proposals on its member,
whether its relations are known, the draft) and gives the section that `renderCard` appends after the forms. A field
being typed in keeps its focus and caret when the card is drawn again. The card is drawn again when the floor being
read changes, and on no timer.

- **Proposals in the city** (`app/proposal-city.ts`, `app/proposal-ghosts.ts`, `render/plan.ts`,
  `render/preview.ts`). The city shows the proposal the card shows in full: a ghost where a moved building would
  stand (hatched where the lot is an estimate, hatched in the warning colour on a crossed frame where the name is
  taken), the building at its old place pale in a dashed outline, thin frames at what still refers to a removed
  type, "Old → New" at a renamed one, and steps on members at their floor while the building is open. One proposal
  at a time; a click on another one in the card or in the list of the panel Agent picks it. Nothing moves by itself,
  except the one glide when the server settles a provisional place.
- **Brownfields of the lens Changes** (`app/changes-lots.ts`, `app/changes-marks.ts`). The lots this analysis left
  carry a double frame (gone: pink, moved away: the colour of "moved"), older brownfields do not. Hover names what
  stood there, a click shows the gone type or goes to the moved one, the mini map shows hollow squares.

**Hatching.** A state that carries a doubt is hatched: `NodeState.Hatched` on a building, `CutSlab.hatched`
on a floor of the opened building, so colour is never the only sign; any lens may set the bit. One pattern
(`src/render/hatch.ts`; the GLSL in `src/render/three/hatch-shaders.ts` is written from the same numbers): diagonal
stripes from the upper left to the lower right as in the legend, anchored in the world (1.4 m apart from close by, a
floor of one storey shows two). Once two stripes would be closer than 7 pixels, every second one thins out and the
others widen until the spacing has doubled; the share of stripe stays 36 %, so nothing flickers, and a face too small
for a stripe gets that share as an even tint. Darker than a light colour, lighter than a dark one; the outline of the
selection stays free, windows show through, lit windows lie on top. A far-view block is hatched if every building in
it that stands out is hatched (`BlockStates`); the mini map hatches a district by the same rule (`drawPlates` with the
`hatch` callback, lines from `hatchSegments`). No draw call, geometry or attribute more; shader bit
`STATE_HATCHED = 64`.

**Lens Changes (key 9).** What changed since the previous analysis. Unchanged buildings are dimmed; new, moved,
renamed, changed and relation-only types have their own colour, changed code a grid on the walls, a weak match is pale and
hatched (an estimate). The list names the types that went and looks at their brownfield; the card says what changed
("Renamed from …", "Moved here from …", "2 members added") and offers "Show the old lot" for a moved one. A switch
"Relations only" starts off: types whose only change is in their relations are dimmed, and the legend still counts
them ("only its relations changed (28): hidden"). The line of the window counts like the lens: "5 changes since the
last analysis, 28 with relations only". The second number appears once the changes per building of the same analysis
have come; the first never changes. Without an earlier analysis the city stays as it is and the lens says
there is nothing to compare yet. Logic in `src/app/changes.ts` (no DOM).

**Changes since the last analysis.** When the server sends `ModelStatus.changes` with changed types, the
legend shows a button "N changes since the last analysis"; a click shows the list the agent reads with `look`
(`ui/changes-line.ts`, `openTextPopup` in `ui/dom.ts`). After renames `city.follow` moves selection, open code,
history and build steps to the new IDs (`app/follow.ts`); a selected ID the new city lacks is dropped, so no empty card
stays. In the build mode "Move to free lot…" lists up to 12 free lots of the building's footprint (`lots.free`) in
words ("14 m east, brownfield"); a click sends `lots.move`; undo moves it back.

**Build mode (Z). The button "Build" in the location bar or the key `Z` switches it on; `Esc` leaves it (first
a swap or a question being asked). Click a building: the card shows a palette of the kinds of building a user may
choose, each with its pictogram and meaning (framework, kiosk and school are facts of the code and not offered), the
place in its district, "Back to the suggestion" and "Swap with…" (then click a building of the same size in the same
district). Click a district: core, middle or edge of its city. Every change is saved by the server at once; `Ctrl+Z`
undoes, `Ctrl+Y` or `Ctrl+Shift+Z` redoes; "Reset to rules…" asks first and takes away everything you set. A tick
"also the suggestions of {agent}" (off each time) takes the agent's suggestions away too. The note names both numbers,
and undo brings both layers back (several requests for a large reset; the step counts once the last is confirmed). A
building at the square or the edge may swap or move: the server sets it to "as laid out" in the same step. The note
says "… was at the square, now as laid out", and undo puts back the lot and the place in one request. The logic is pure (`app/build-mode.ts`), the card section is `ui/build-panel.ts`.

**Dragging a building** (`app/drag.ts`, `app/build-drag.ts`, `render/lots.ts`, `render/three/drag.ts`). In the
build mode a building can be taken by the mouse or a finger (up to 4 px it is a click; the camera holds from the
press): onto a building of the same size in its district (swap, both shown as ghosts), onto a free lot (the view asks
`lots.free`, frames the squares and snaps), with a ghost at the target. Another size is blocked (what stands in the
way is hatched red); another district shows a dashed outline and asks whether to make a proposal. A few words beside
the pointer say what letting go does. `Esc` cancels the drag only; undo works as for the card.

**Origin of the zoning** (`app/zoning-origin.ts`). The bar of the build mode has a row about where the zoning comes
from: from the repository, your own (and whether the repository brings another), "Adopt the repository's zoning…"
(asks first) and "Back to my zoning (time)". A switch clears undo and redo.

## Lenses that rate: Complexity and Layers

`render/lens-ramp.ts` holds the ramp of the tiers (from the middle of viridis: lighter is more complex, brightness
rising at every step), the palette, the class colours (Okabe-Ito) and `classLook`. `app/lens-tiers.ts` paints the dusk
of any lens that rates in tiers (`paintTiers`, `dayPaint`); `ui/lens-key.ts` draws the whole legend as a table
(`LensKey`). `app/complexity.ts` and `app/layers.ts` paint, and give legend, chips, card and list of the two lenses;
ratings, paints and lists are cached per package and metric, and the count of the list is taken without building it
while the list is closed. The metric comes from `scene.metric` (`ViewApp.setMetric`), is remembered per lens and
travels with bookmarks and history. Complexity: tier 0 dimmed, tier 1 the dark shape of the city, tiers 2 to 4 glow;
"not known" is a faint hatched grey, never on the ramp; generated code is dimmed; the five highest carry their name.
Floors are coloured by `memberComplexityTier` (`slabComplexity` in `app/floors.ts`); fields and events have no code
paths. Layers: colour by layer or role; certain is solid, derived by the provider hatched, derived from names paler
and dotted (`NodeState.Dotted`); when all buildings share one origin there is no pattern and the words say it.
Far-view blocks carry the glow (`standOut`, `blockWeight`, `litTilesNear` in `render/hatch.ts`): at 100,000 buildings
a change of metric takes 10 to 40 ms and the dusk keeps 56 frames per second (headless Chrome, integrated GPU).

## Lenses Impact and Architecture

Both read the type relations the full city package carries (`CityPackage.relations`); without them they say so and
stay in daylight. `app/impact.ts`: `impactFor` computes `impactOf` per selection and kinds (the last 8 kept per
package); `paintImpact` lights the stages, lighter the nearer, lets distance 3 or more recede when the impact is wide,
dots types in test projects (`NodeState.Dotted`) and hatches types reached only through uncertain relations
(`NodeState.Hatched`); a type an uncertain relation brings nearer than its certain way keeps its colour, and hover,
list and the card of the selection name both distances;
labels name the selection, the carriers and the cities. Filter bar (`impactChips`: reach, tests, uncertain, kinds),
key, card, hover and list (nearest first) come from the same module. `app/architecture.ts`: `paintArchitecture`
draws cycles of up to 12 types as glowing rings with their relations, the weakest cut dashed and named; knots of 50
types or more hatched, not glowing, with a label; cycles of districts and of up to 5 cities as frames on the ground
(`RelationPaint.marks`, shown with `setLotMarks`); examples of relations against the layers and the strongest against
the flow as arcs. The findings are computed once per package by `ArchitectureSource`: in a worker
(`architecture-worker.ts`, started when a package of 30,000 relations or more arrives), else on the main thread a
turn later; the lens says "finding cycles …" meanwhile. A row of the list selects the members of a cycle (up to 200);
the card of several selected names their cycle. Keys 6 and 7. The key of every lens puts range and kind under the
word, so a narrow panel cuts nothing. At 100,000 types: a selection in Impact is on screen in 50 to 130 ms, the cycles
take half a second in the worker, the dusk keeps about 55 frames per second.

## Lens Path and the city gates

`app/path.ts`: without a selection the gates glow at dusk in the colour of their kind, with a pattern for their origin
(solid: analysis of use or a certain role; hatched: a role the provider derived; dotted: a name), one sign per city at
its southern edge (`ArcLabel.at`). With one type the way from the nearest gate, with two the way between them, with
`onward` the stages and the strongest chain: numbered stations, arcs coloured by kind, dispatch dotted
(`RenderArc.pattern`), uncertain steps dashed, up to three ways (the others quieter, switchable), an avoided hub hatched
and named; no way says so and shows the way back. Filter bar (question, way, answer, "N of M gates reach it", walk),
key, card, hover and list (a row flies to the station) come from the same module; key 5. "Walk this path" plays the way
as a tour of the window (`app/local-tour.ts`) with the tour bar. Labels keep clear of the mini map and the filter bar
(`setLabelKeepOut`) and are left out rather than cut at the edge of the view. At 100,000 types a question is on screen
in 20 to 200 ms; the camera moves at 18 ms per frame at dusk.

## Lens Hotspots (key 8)

`app/hotspots.ts`: where is the code complicated *and* changed often? Each type gets the lower of its complexity tier
and its change tier, painted at dusk on a warm ramp of its own (`HOT_RAMP_STOPS`); the five hottest carry "Name ·
complexity × changes". Types whose history is not known are hatched grey ("not known" is never "rarely changed"),
generated code is dimmed. The legend shows the complexity × changes matrix and the changes alone; the list has the tabs
*Hotspots*, *Changed most* and *Districts* (with "whole cities"); the card gives changes, the number of authors (names
are never read), the last change and the window of history. The metric is cyclomatic, cognitive, the largest member or
lines. Without a Git history the city stays in daylight and says why; while a new history is read the old one stays.
At L: lens on screen in 34 ms, a new history after a commit in 46–52 ms in the window, the list in 0.2 s (one shared
`Intl.NumberFormat`: `toLocaleString` per call cost 3.6 s in Chrome). Key **F** in the lens Path frames every station
of the way shown.

## 2D map

Without WebGL 2, with a software renderer (setting Auto), or after a lost graphics context, the window draws the same
city from above on a Canvas 2D (`src/render/flat/`): plates, buildings (height as brightness), ground, labels,
selection, lens colours and dusk, arcs, previews and the postcard. `SwitchingRenderer` (`src/render/switch-renderer.ts`)
decides and replays the state; `view-choice.ts` holds the rules. WebGL 2 is probed before the city loads, so a browser
without it starts on the map without errors from three.js. Settings → View: Auto / 3D city / 2D map (cookie
`codecivitas_view`, `?view=auto|3d|2d`); back to 3D by reloading. Large cities are painted once into a picture that the
moving map shifts and scales, and painted sharp again at rest (L overview, panning: 1.5 ms a frame). Of more than
200 arcs the map draws the 200 that lead in full (most code locations first, then nearest to the focus; `leadingArcs`
in `flat-arcs.ts`) and the others as fine lines under them, so the map shows through; `stats().arcs` names the two
numbers and the legend says "1,800 more arcs as fine lines" (`fineArcsLegend`).
In the overview of a large city what a lens lights keeps at least 1.5 px (`litRects`).
`FlatCityRenderer` (`flat-renderer.ts`) keeps mounting, disposing and `stats()` and hands every other member on to its
parts under `flat-renderer/`: frames (`loop.ts`), the city and what a lens sets on it (`city.ts`), ground and buildings
(`world.ts`), pictures of them and the postcard (`pictures.ts`), arcs (`arcs.ts`), what lies over the ground
(`overlay.ts`), names (`labels.ts`), camera motion and input (`motion.ts`), picks (`picks.ts`), previews and marks
(`marks.ts`). What more than one place uses lives in `state.ts`; the parts call each other through `host.ts` (made in
`wiring.ts`). `test/flat-renderer-trace.test.ts` runs the whole map on recording canvases (`test/flat-trace-kit.ts`);
with `FLAT_TRACE_DIR` a run writes its trace, with `FLAT_TRACE_EXPECT` it must match one written before.
`ThreeCityRenderer` (`three/renderer.ts`) hands every member on to one of its parts under `three/renderer/`: the
lifetime of the WebGL context (`lifetime.ts`), the frame loop (`loop.ts`), what follows the camera (`view.ts`), the
layers of the scene (`layers.ts`), the city and what a lens sets on it (`city.ts`), camera motion (`motion.ts`), picks
(`picks.ts`), previews (`previews.ts`), the trail and the mark of pointing (`marks.ts`), building sites (`sites.ts`),
the agents at the airport (`agents.ts`), the graphics level (`detail.ts`), pictures (`postcard.ts`), the benchmark
(`bench.ts`) and `stats()` (`report.ts`). What more than one part uses lives in `state.ts`; the parts call each other
through `host.ts` (made in `wiring.ts`). `test/three-renderer-trace.test.ts` runs the whole 3D city on a WebGL 2
context that writes down every call (`test/three-trace-kit.ts`): with `THREE_TRACE_DIR` set it writes the traces, with
`THREE_TRACE_EXPECT` it compares with traces written before a change.

## Languages

The window speaks English and German. Every visible text comes from a table: `messages(area, { key: { en, de } })`
in `src/i18n/i18n.ts`, with `{placeholders}`, plurals `{ one, other }` chosen by `count`, and numbers and dates
formatted per language. The page names keys (`data-i18n`, `data-i18n-title`, `data-i18n-aria-label`,
`data-i18n-placeholder`); `src/app/page-text.ts` fills them. The language follows the browser, can be chosen in
Settings or the palette, is kept in the cookie `codecivitas_language` and switches live. `?lang=pseudo` marks every
table text with ⁅ ⁆ to find text outside the tables. Sentences core also writes for the agent keep core's English;
their German forms live in `src/i18n/core/`. What the agent reads (`look`) never changes with the window's language.
`test/i18n-catalog.test.ts` checks both languages, placeholders, the page and a scan of the sources.

## Postcard

`src/ui/postcard.ts` (layout, pure) and `src/ui/postcard-panel.ts` (dialog), from *Places* and the palette: wide,
square or portrait, also at double size; the whole city or this view. A picture drawn at the card's size by
`CityRenderer.capture`, framed on paper with name (never a path, editable), date and size, lens and short legend, and
a small mark. Preview first, then a PNG download or a copy to the clipboard. Nothing goes to the server.

## Townscape details

Parallel ways between the same two regions are drawn as one wide street (`render/way-bands.ts`): the space between
them is paved, each half with its way (state, click, no trees), inner sides open without line, kerb, wall or lamp, a
double line between the ways; bridges side by side become one wide bridge. Borders of forest and water are frames
(`frameParts`, a quarter less painted area at L). Labels stay inside the view at the top and bottom too. People keep
clear of annexes in front of a building (`frontAnnexes`). Dusk of the lenses: a blue hour in the light theme, a deep
neutral dusk in the dark one. The lens Changes shows new, changed and removed members on the floors; a selection
follows a rename, a weak one as an estimate. The card of a district names its ring. The lens Path says when its
search was `limited`; Hotspots and buildings under construction name why Git is refused.

Above the height cap a building carries a spire that grows a step with every doubling of its lines (`spireHeight` in
`render/building-shape.ts`), so a type of twenty times the cap stands out from one just above it. From afar a capped
building is a block of its own with its spire; on the 2D map the spire is a pyramid seen from above with a shadow.

## City chronicle

A notice once per visit (bottom centre) with the sentence of `look`, "Show what changed" and "Dismiss"; it waits for a
tour, the first start, an agent's proposal, build mode, a presentation or a narrow sheet, and goes 60 s after the user
works. The Upkeep area (clock icon, only with a chronicle, a badge with the number of changes) has the tab Chronicle:
sentence, comparison, counts, hot districts and cities, groups, architecture, up to 30 types (each row flies there),
a change of analyser and the earlier visits. The lens Changes switches "Since: last analysis / your last visit"
(`ChangesFilter.visit`). Focus and visibility send `ViewState.presentAt` (only the leading window, at most every 15 s),
a sign for the chronicle that pauses no tour. The proposal preview shows buildings that make room in a full district
(dashed outline where they stand, hatched ghost and dashed arrow where they would stand) and names them in the card.
Tours: only the leading window speaks; a lost end-of-station step is sent again on reconnect. All numbers go through
`ui/number.ts` (one shared `Intl.NumberFormat`).

## Tours

`app/tour-player.ts` paces a tour without DOM: it takes the `tour` message and the confirmation of a station's scene
(`ViewApp` event `tourArrived`), shows the text sentence by sentence and asks for the next station with
`tour.control { action: "next", at, auto: true }` only while the tour plays at that station. Speech is
`app/tour-speech.ts` (Web Speech, voice by language, silent with subtitles when there is none), only after the user
switched sound on. `ui/tour-text.ts` holds the words (origin with the agent's own name, why the tour waits, station
list, language and level), `ui/tour-bar.ts` draws the bar with text nodes only. Tour controls and the question field
are no user input (`ViewApp.sendTour`); chips and names in the text navigate, and the server pauses the tour. Keys
while the bar shows: Space, ← →, Esc (see [Keys](#tour-bar)). "Present" leaves only the city and the bar. The panel Tours lists the saved tours
of the solution and starts them.

## Buildings under construction

The `construction` message is drawn as building sites (`render/construction.ts` for the picture,
`render/three/construction.ts` for drawing it): a fine, see-through scaffold around a changed building (the grid is
drawn in the shader, so a far scaffold turns into a veil instead of flickering); a crane at a new one, and a barrier
with an excavator at a deleted one; a pit in a park of the district for new files; one sign per district from the
server's summary rule on ("32 of 159 under construction"), whose scaffolds come back when you come close or select
something in it. The scaffold shows by day, by night and under every lens.

The new facade goes up in courses while somebody works and is finished once the analysis has the change. A few
workers appear at changes younger than two minutes (at most 16 sites, 22 workers). They move only while they are in
view, at most 30 frames per second, and never under reduced motion; without a young change no frame is drawn. The card
says what changed where ("Under construction since the last commit: lines 33–40 in BatchService.cs, 2 min ago"), the
legend has one entry, Places lists the sites with a filter (all, changed, new, deleted, new files), and the opened
building shows scaffold tubes on the floors whose lines changed. A commit takes everything down with a short
animation. A server without the message, and a renderer without `setConstruction`, work as before.

## Agent timeline

```
src/app/timeline.ts          the timeline message as the panel Agent shows it: rows, what runs, filters, the note
```

The panel Agent starts with the timeline: what the agent does now and what it did before, one row per tool call of
AICB and, with AICB's hook for Claude Code, of the agent's own tools (Read, Edit, Bash …).

- **Running now** stands on top, the longest running first; its time counts on each second, by the server's clock.
  Below it **What happened**, newest first: the time of day, the tool, the agent, what it was about (the building,
  the file, the names asked, a pattern, or the program a command starts, never its arguments) and how long it took. A failed call, a refused one (denied
  in auto mode, or refused or blocked when the agent ended its turn without its end; shown as no error), a call nobody
  wrote an end for, and a call known only from its footprint say so; the tooltip says why.
- A row with a building flies there. The rows of an agent have the colour of its footprints.
- Filters by agent and by source (aicb or the agent's tools) are groups of choices, not drop-downs: the panel is
  rebuilt with each message. The history shows 40 rows, more on request; the server sends the newest 250 of the
  last 8 hours, and says how many are left out.
- One line says what the timeline cannot show yet and what would bring it: only footprints (an AICB older than
  0.5.600.1), no hook (`aicb init --trace` in the project folder, then restart Claude Code), or both mixed. A server
  without the message shows no timeline; the footprints are unchanged.

## To-do list

```
src/app/todos.ts             rows, counts and pins of the to-do list, the request for the chat
```

- **Remember a building for later:** `T` or *To do…* in the card. The form asks for the kind (*Refactor*, *Review*,
  *Test*, *Later*) and an optional line of text; `Enter` saves, `Esc` closes. The server keeps the list per solution;
  nothing goes into the code.
- **In the city:** a small flag on a pole over every building with open entries, one letter and colour per kind
  (R, ?, T, L), a number when there are more entries than kinds. A click on the flag goes to the building.
- **In the card:** the open entries of the type; a click changes one (with *Copy request*: a sentence such as "Please
  refactor Shop.Billing.InvoiceService: Split it." for the chat, and *Delete*), `✓` ticks it off.
- **Panel *Places*:** the list to work through, open entries in the order they were made, filter by kind, done ones
  on request (struck through, can be opened again), `×` deletes, *Copy the sentence* asks the agent to go through
  the open entries. The agent reads them with `look`; the bar counts them at *Places*.

## Framing beside the panels

What the camera frames keeps clear of what the window lays over the city: the selection card (always the right edge,
also in the moment before it is drawn), the mini map and its buttons, the filter bar, the bars of build mode and of a
tour, the subtitles (`frameInsets`, `freeArea` in `render/framing.ts`; `setFrameCover` on the renderer). The middle of
the framed box goes to the middle of the free area; the orbit point stays the middle of the screen. The same holds
on the map from above and on the 2D map. A proposal picked in the card or the list frames where it starts and where
it ends (`planFrame` in `app/proposal-city.ts`). After every flight the server hears what is in view
(`FLIGHT_REPORT_MS`).

Labels keep clear of the same panels. A long dotted name keeps its last parts ("…SelectionLab.Contracts",
`shortLabel`); coloured words carry a wider halo. The card of a partial type shows its main file (named like the
type, else the largest) and folds the others (`ui/type-files.ts`); the code panel opens the main file and lists it
first. The lens Unused lets buildings with unused members glow and names the five largest candidates; Complexity and
Hotspots rank outside tests as `look` does; lenses without a finding say so in the chip and the legend. The
complexity ramp runs from deep blue to near white, without green, checked for colour vision deficiencies.

When the code panel or a panel takes room and covers the selection, the camera glides it back into the free area at
the same distance; a selection still in view does not move. The files of a partial type have a row of their own that
scrolls sideways, and from six files on a list instead (`fileChooser`); the page itself never scrolls sideways. The
legend line comes first: the line about changes takes its short form, then the counts and the planning give way.

## Analysis and surveying anew

The data state at the top right is a button. Its popup (and Settings › Data) shows the ready sentence from the counts,
how fresh the analysis is (running since, files newer than the analysis with examples, next analysis, last one
failed, current), the notes of the analyser and, with way 2, "Analyse again". With way 1 the window says it waits for
your agent, and after a minute it suggests asking the agent. The build bar offers "Survey anew…", suggested (with a dot
on the build switch) when the server measured a markedly more compact fresh layout; it asks first, then says what
moved with an Undo in the note, frames the land and clears the build mode's undo stack; "Undo survey (HH:MM)" stays
while the server keeps the plan before. Logic and words live in `src/ui/analysis.ts` and `src/app/city-actions.ts`.

The card counts the distinct types that use a type, the tests apart (`counts.dependents`); construction lines say what
was inserted; the tour bar says when the agent is showing something. A tour that starts closes the build mode, and the
build mode pauses a playing tour. The search ranks by tier, production before tests; a prefix that only takes the
first letter of the next word counts as "contains". A district named like its parent is left out of search and labels.

## Layer direction and the footer

Settings › Layer direction sets how the lens Architecture reads relations between Infrastructure and Application or
Domain: Auto (no direction there, the safe default), Clean (Infrastructure is outside) or Classic (Infrastructure is at
the bottom). It belongs to the solution: the window shows what the server's status says and waits for it after a pick;
an older server that does not answer leaves it at Auto after 10 s, and the window says so. The lenses Architecture and
Layers name a direction other than Auto in their legend line, and their settings lead to the choice. Logic and words
live in `src/app/layer-style.ts`.

The planning line of the footer uses the window's font and says it in a few words when the sentence does not fit; the
tooltip has the sentence. From afar the tallest spires keep a wider foot, and the names of cities and districts step
below their anchor instead of covering one.

## Development page

```
pnpm --filter @codecivitas/view dev          # http://localhost:5173
pnpm --filter @codecivitas/view build:dev    # bundles the page; shows the bundle size
pnpm --filter @codecivitas/view typecheck:dev
```

The page generates a model with `generateModel(PRESETS[preset])` from `@codecivitas/sample` and lays it out with
`buildCity` from `@codecivitas/core`.

| URL parameter | Values | Meaning |
|---|---|---|
| `preset` | `tiny`, `S`, `M`, `L` | size of the generated model (40, 2 000, 20 000, 100 000 types) |
| `seed` | integer | seed of the generator |
| `lod` | pixels, `0` = off | level-of-detail threshold |
| `bench` | `1`, `sync` | run the benchmark after loading |
| `night` | `1` | the city of dark mode: night, and deep dusk with the arcs demo (the page itself stays light) |
| `agents` | `0` … `5` | agents at the airport when the page opens, their aircraft at the gates |
| `detail` | `1` … `5` | graphics level |

The buttons *Agent +* and *Agent −* let an agent come and go (an aircraft lands, an aircraft takes off), *Agents
work* switches their light. The status line shows how many aircraft there are and whether one moves, and names the
agent under the pointer. This is a help of the page: the server is not involved.

Mouse: drag moves the map, right drag turns and tilts around the ground point in the centre, the wheel
zooms towards the pointer and, close to the ground, turns the view flatter. Click selects, double click flies there. `Home` shows the land, `F` frames the
selection, `Esc` clears it.

The **benchmark** flies a circle high above the land and then a low pass between the buildings. The button
measures frames as displayed (browsers throttle hidden windows and remote desktop sessions). Shift-click, or
`bench=sync`, draws the same flight back to back and waits for the GPU after every frame; that reports the
cost of a frame independent of the display. It includes what follows the camera in the window (mini map, anchor
of the code panel). With the map from above on, the same call measures the map.
