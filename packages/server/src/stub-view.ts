/**
 * Stub view: a 2D top-down map that speaks the full view protocol.
 *
 * It exists so the core loop (LLM shows → user clicks → LLM knows the selection) can be tested before the real
 * view exists. The server serves it when no built view is configured. Plain JS, no dependencies,
 * no external requests. All labels are drawn on the canvas or set via textContent, never as HTML.
 */

export const STUB_VIEW_HTML = /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>CodeCivitas</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { color-scheme: dark; --bg:#14171c; --fg:#d8dde3; --muted:#8a939e; --accent:#ffb347; --panel:#1d2128; }
  html, body { margin:0; height:100%; background:var(--bg); color:var(--fg); font:13px/1.4 system-ui, sans-serif; overflow:hidden; }
  #map { position:absolute; inset:0; width:100%; height:100%; cursor:grab; }
  #bar { position:absolute; left:0; right:0; top:0; padding:6px 10px; background:rgba(20,23,28,.85); display:flex; gap:14px; align-items:center; }
  #bar b { color:var(--accent); }
  #status { position:absolute; left:0; right:0; bottom:0; padding:4px 10px; background:rgba(20,23,28,.85); color:var(--muted); font:12px ui-monospace, monospace; }
  #card { position:absolute; right:10px; top:40px; width:320px; max-height:45%; overflow:auto; background:var(--panel); border-radius:6px; padding:10px; display:none; }
  #code { position:absolute; right:10px; bottom:30px; width:560px; max-width:60%; height:40%; overflow:auto; background:var(--panel); border-radius:6px; display:none; }
  #code pre { margin:0; padding:10px; font:12px ui-monospace, monospace; white-space:pre; }
  #code .hl { background:rgba(255,179,71,.15); display:block; }
  #suggest { position:absolute; left:50%; top:44px; transform:translateX(-50%); background:var(--panel); border:1px solid var(--accent); border-radius:6px; padding:8px 12px; display:none; }
  button { background:#2b313a; color:var(--fg); border:1px solid #3a424d; border-radius:4px; padding:2px 8px; cursor:pointer; }
  .muted { color:var(--muted); }
  body.follower { filter: grayscale(.7) brightness(.6); }
</style>
</head>
<body>
<canvas id="map"></canvas>
<div id="bar"><b>CodeCivitas</b><span id="title" class="muted">connecting…</span><span class="muted">Stub view: 2D map until the 3D view is ready</span></div>
<div id="suggest"><span id="suggestText"></span> <button id="suggestApply">Show</button> <button id="suggestDismiss">Dismiss</button></div>
<div id="card"></div>
<div id="code"><pre id="codeText"></pre></div>
<div id="status">…</div>
<script>
(function () {
  "use strict";
  var PROTOCOL = "codecivitas.ws/0.1", USER_PRIORITY_MS = 3000;
  var KIND = { Land: 0, Region: 1, City: 2, District: 3, Building: 4 };
  var canvas = document.getElementById("map"), ctx = canvas.getContext("2d");
  var $ = function (id) { return document.getElementById(id); };
  // The token of the server, as the built window finds it (view/src/bridge/access.ts): a one-time code or the token in
  // the address, which leaves the address at once, else the one this tab stored. Never kept in the address or history.
  var TOKEN_KEY = "codecivitas_token", token = "";
  function stored() { try { return sessionStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; } }
  function store(t) { try { sessionStorage.setItem(TOKEN_KEY, t); } catch (e) {} }
  function findToken(then) {
    var params = new URLSearchParams(location.search), launch = params.get("launch"), given = params.get("token");
    if (launch !== null || given !== null) {
      params.delete("launch"); params.delete("token");
      var rest = params.toString();
      try { history.replaceState(history.state, "", location.pathname + (rest ? "?" + rest : "") + location.hash); } catch (e) {}
    }
    if (given) { store(given); return then(given); }
    if (!launch) return then(stored());
    fetch("/launch", { method: "POST", body: launch, cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (b) { var t = b && typeof b.token === "string" ? b.token : ""; if (t) store(t); then(t || stored()); }, function () { then(stored()); });
  }
  var ws, viewId = null, generation = 0, lead = true, status = { state: "none" };
  var city = null, byId = new Map();
  var scene = { select: [], lens: "overview", focus: null, camera: null, open: null, marks: [] };
  var arcs = [], userActiveAt = 0, lastActions = [], pendingSuggestion = null, requestNo = 0, arcsPending = null, ackAfterArcs = [];
  var cam = { x: 0, z: 0, scale: 1 }, flight = null, userMovedCamera = false, lastFrame = [];

  // ---- protocol ---------------------------------------------------------------------------------
  function send(m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); }
  function connect() {
    ws = new WebSocket("ws://" + location.host + "/ws?token=" + encodeURIComponent(token));
    ws.onopen = function () { send({ type: "hello", protocol: PROTOCOL, capabilities: { host: "window", webgl: false, toolCalls: false, speech: false, tours: false } }); };
    ws.onmessage = function (e) { onMessage(JSON.parse(e.data)); };
    ws.onclose = function () { $("title").textContent = "disconnected, retrying…"; setTimeout(connect, 1500); };
  }
  function onMessage(m) {
    switch (m.type) {
      case "hello": viewId = m.viewId; generation = m.generation; break;
      case "model.status": status = m.status; break;
      case "city": loadCity(m.city); break;
      case "views.lead": lead = m.viewId === viewId; document.body.classList.toggle("follower", !lead); break;
      case "scene": onScene(m); break;
      case "arcs": if (m.requestId === arcsPending) { arcs = m.arcs; arcsPending = null; flushAcks(); } break;
      case "details": showDetails(m.details); break;
      case "source": showSource(m.source); break;
      case "error": console.warn("server error", m); break;
    }
    draw();
  }

  // ---- city package -----------------------------------------------------------------------------
  function bytes(b64) { var s = atob(b64), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a.buffer; }
  function loadCity(enc) {
    var c = enc.columns;
    city = {
      stage: enc.stage, n: enc.nodeCount, strings: enc.strings, palette: enc.palette, bounds: enc.bounds,
      kind: new Uint8Array(bytes(c.kind)), parent: new Int32Array(bytes(c.parent)), end: new Int32Array(bytes(c.subtreeEnd)),
      idRef: new Uint32Array(bytes(c.idRef)), labelRef: new Uint32Array(bytes(c.labelRef)), lot: new Float32Array(bytes(c.lot)),
      height: new Float32Array(bytes(c.height)), color: new Uint16Array(bytes(c.color)), flags: new Uint8Array(bytes(c.flags))
    };
    byId = new Map();
    for (var i = 0; i < city.n; i++) byId.set(city.strings[city.idRef[i]], i);
    $("title").textContent = city.strings[city.labelRef[0]] + (city.stage === "site" ? " (building land, waiting for model)" : "");
    frameNodes([], true);
  }
  function idOf(i) { return city.strings[city.idRef[i]]; }
  function labelOf(i) { return city.strings[city.labelRef[i]]; }

  // ---- scenes -----------------------------------------------------------------------------------
  function onScene(m) {
    var t0 = performance.now();
    if (m.origin === "llm" && Date.now() - userActiveAt < USER_PRIORITY_MS) {
      pendingSuggestion = m.scene;
      $("suggestText").textContent = "Your agent wants to show: " + describe(m.scene);
      $("suggest").style.display = "block";
      ack(m.seq, "suggested", "user-active", t0);
      return;
    }
    applyScene(m.scene, m.origin !== "server");
    // The report must describe what is visible, so wait for the arcs (at most 1.5 s).
    if (arcsPending) {
      var entry = { seq: m.seq, t0: t0 };
      ackAfterArcs.push(entry);
      setTimeout(function () { flushAcks(entry); }, 1500);
    } else ack(m.seq, "applied", undefined, t0);
  }
  function describe(s) {
    var ids = (s.select || (s.camera && s.camera.frame) || []);
    return ids.length ? ids.map(function (id) { var i = byId.get(id); return i === undefined ? id : labelOf(i); }).join(", ") : (s.lens || "view change");
  }
  function applyScene(s, animate) {
    ["select", "lens", "metric", "path", "focus", "camera", "open", "marks"].forEach(function (k) { if (s[k] !== undefined) scene[k] = s[k]; });
    if (s.camera) { userMovedCamera = false; frameNodes(s.camera.frame || [], !animate); }
    if (s.select !== undefined || s.lens !== undefined || s.focus !== undefined) requestArcs();
    if (s.open !== undefined) { if (s.open) requestSource(s.open.symbol, s.open.line); else $("code").style.display = "none"; }
    if (s.select && s.select.length === 1) send({ type: "details.request", requestId: "d" + (++requestNo), id: s.select[0] });
    if (s.select && s.select.length === 0) $("card").style.display = "none";
  }
  function flushAcks(only) {
    ackAfterArcs = ackAfterArcs.filter(function (e) {
      if (only && e !== only) return true;
      ack(e.seq, "applied", undefined, e.t0);
      return false;
    });
  }
  function ack(seq, st, reason, t0) {
    var report = { status: st, focus: scene.select.slice(0, 20), visible: visibleCounts(), durationMs: Math.round(performance.now() - t0) + (flight ? 600 : 0) };
    if (reason) report.reason = reason;
    send({ type: "scene.ack", seq: seq, report: report });
  }
  function visibleCounts() {
    var inc = 0, out = 0, sel = new Set(scene.select);
    arcs.forEach(function (a) { if (sel.has(a.to)) inc++; else if (sel.has(a.from)) out++; });
    var buildings = 0, dimmed = 0, related = relatedSet();
    if (city) for (var i = 0; i < city.n; i++) if (city.kind[i] === KIND.Building) { buildings++; if (related && !related.has(i)) dimmed++; }
    return { buildings: buildings, dimmed: dimmed, incoming: inc, outgoing: out };
  }
  function relatedSet() {
    if (scene.lens !== "relations" || scene.select.length === 0 || !city) return null;
    var s = new Set();
    function addSub(id) { var i = byId.get(id); if (i === undefined) return; for (var j = i; j < city.end[i]; j++) s.add(j); }
    scene.select.forEach(addSub);
    arcs.forEach(function (a) { addSub(a.from); addSub(a.to); });
    return s;
  }
  function requestArcs() {
    arcs = []; arcsPending = null;
    if (scene.select.length === 0 || scene.lens !== "relations") return;
    var f = scene.focus || { direction: "both", depth: 1, rest: "dim" };
    var q = { from: scene.select, direction: f.direction, depth: f.depth, collapse: "building" };
    if (f.kinds && f.kinds.length) q.kinds = f.kinds;
    arcsPending = "a" + (++requestNo);
    send({ type: "arcs.request", requestId: arcsPending, query: q });
  }
  function requestSource(id, line) {
    var m = { type: "source.request", requestId: "s" + (++requestNo), id: id };
    if (line) m.line = line;
    send(m);
  }

  // ---- user input -------------------------------------------------------------------------------
  function userAction(action, target) {
    userActiveAt = Date.now();
    lastActions.unshift(target ? { at: userActiveAt, action: action, target: target } : { at: userActiveAt, action: action });
    lastActions = lastActions.slice(0, 10);
    send({ type: "state", state: { scene: scene, userActiveAt: userActiveAt, lastActions: lastActions, inView: inView() } });
  }
  function inView() {
    if (!city) return [];
    var out = [], w = canvas.width / devicePixelRatio, h = canvas.height / devicePixelRatio;
    for (var i = 1; i < city.n && out.length < 20; i++) {
      if (city.kind[i] !== KIND.City && city.kind[i] !== KIND.District) continue;
      var r = rect(i);
      if (r[0] < w && r[1] < h && r[0] + r[2] > 0 && r[1] + r[3] > 0 && r[2] > 40) out.push(idOf(i));
    }
    return out;
  }
  var drag = null;
  canvas.addEventListener("mousedown", function (e) { drag = { x: e.clientX, y: e.clientY, moved: false }; flight = null; });
  function cameraTouched() { userMovedCamera = true; }
  window.addEventListener("mousemove", function (e) {
    if (!drag) return;
    var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) { drag.moved = true; cameraTouched(); }
    cam.x -= dx / cam.scale; cam.z -= dy / cam.scale; drag.x = e.clientX; drag.y = e.clientY; draw();
  });
  window.addEventListener("mouseup", function (e) {
    if (drag && !drag.moved) pick(e.clientX, e.clientY);
    else if (drag) userAction("camera");
    drag = null;
  });
  canvas.addEventListener("wheel", function (e) {
    e.preventDefault(); flight = null; cameraTouched();
    var before = toWorld(e.clientX, e.clientY), k = Math.exp(-e.deltaY * 0.0015);
    cam.scale = Math.max(0.01, Math.min(80, cam.scale * k));
    var after = toWorld(e.clientX, e.clientY);
    cam.x += before[0] - after[0]; cam.z += before[1] - after[1]; draw();
  }, { passive: false });
  function pick(cx, cy) {
    if (!city) return;
    var p = toWorld(cx, cy), best = -1, bestArea = Infinity;
    for (var i = 1; i < city.n; i++) {
      var o = i * 4, x = city.lot[o], z = city.lot[o + 1], w = city.lot[o + 2], d = city.lot[o + 3];
      if (p[0] >= x && p[0] <= x + w && p[1] >= z && p[1] <= z + d && w * d < bestArea) { best = i; bestArea = w * d; }
    }
    scene.select = best > 0 ? [idOf(best)] : [];
    if (best > 0 && city.kind[best] === KIND.Building) send({ type: "details.request", requestId: "d" + (++requestNo), id: idOf(best) });
    else $("card").style.display = "none";
    requestArcs();
    userAction("select", best > 0 ? idOf(best) : undefined);
    draw();
  }
  $("suggestApply").onclick = function () { if (pendingSuggestion) applyScene(pendingSuggestion, true); pendingSuggestion = null; $("suggest").style.display = "none"; userAction("camera"); draw(); };
  $("suggestDismiss").onclick = function () { pendingSuggestion = null; $("suggest").style.display = "none"; };

  // ---- camera -----------------------------------------------------------------------------------
  function frameNodes(ids, instant) {
    if (!city) return;
    lastFrame = ids;
    if (canvas.width === 0 || canvas.height === 0) return; // pane not laid out yet; resize() reframes
    var minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity, list = ids.length ? ids : [idOf(0)];
    list.forEach(function (id) {
      var i = byId.get(id); if (i === undefined) return;
      var o = i * 4; minX = Math.min(minX, city.lot[o]); minZ = Math.min(minZ, city.lot[o + 1]);
      maxX = Math.max(maxX, city.lot[o] + city.lot[o + 2]); maxZ = Math.max(maxZ, city.lot[o + 1] + city.lot[o + 3]);
    });
    if (!isFinite(minX)) return;
    var w = canvas.width / devicePixelRatio, h = canvas.height / devicePixelRatio;
    var span = Math.max(maxX - minX, maxZ - minZ, 30);
    var target = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, scale: Math.min(w, h) * 0.8 / span };
    if (instant) { cam = target; draw(); return; }
    flight = { from: { x: cam.x, z: cam.z, scale: cam.scale }, to: target, t0: performance.now() };
    requestAnimationFrame(tick);
  }
  function tick(now) {
    if (!flight) return;
    var t = Math.min(1, (now - flight.t0) / 600), e = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    cam = { x: flight.from.x + (flight.to.x - flight.from.x) * e, z: flight.from.z + (flight.to.z - flight.from.z) * e,
            scale: Math.exp(Math.log(flight.from.scale) + (Math.log(flight.to.scale) - Math.log(flight.from.scale)) * e) };
    draw();
    if (t < 1) requestAnimationFrame(tick); else flight = null;
  }
  function toWorld(cx, cy) { var w = canvas.width / devicePixelRatio, h = canvas.height / devicePixelRatio; return [cam.x + (cx - w / 2) / cam.scale, cam.z + (cy - h / 2) / cam.scale]; }
  function rect(i) {
    var w = canvas.width / devicePixelRatio, h = canvas.height / devicePixelRatio, o = i * 4;
    return [(city.lot[o] - cam.x) * cam.scale + w / 2, (city.lot[o + 1] - cam.z) * cam.scale + h / 2, city.lot[o + 2] * cam.scale, city.lot[o + 3] * cam.scale];
  }

  // ---- drawing ----------------------------------------------------------------------------------
  function resize() {
    canvas.width = innerWidth * devicePixelRatio; canvas.height = innerHeight * devicePixelRatio;
    if (city && !userMovedCamera) frameNodes(lastFrame, true); else draw();
  }
  window.addEventListener("resize", resize);
  var FILL = ["#1b1f25", "#20252c", "#262c35", "#2d343e"];
  function draw() {
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    if (city) {
      var sel = new Set(scene.select.map(function (id) { return byId.get(id); })), related = relatedSet();
      for (var i = 0; i < city.n; i++) {
        var r = rect(i); if (r[2] < 0.6 && city.kind[i] === KIND.Building) continue;
        if (r[0] > innerWidth || r[1] > innerHeight || r[0] + r[2] < 0 || r[1] + r[3] < 0) continue;
        var k = city.kind[i], dim = related && !related.has(i);
        ctx.globalAlpha = dim ? 0.25 : 1;
        if (k === KIND.Building) {
          var base = city.palette[city.color[i]] || "#888";
          var hgt = city.height[i] / Math.max(1, city.bounds.maxHeight);
          ctx.fillStyle = base; ctx.fillRect(r[0], r[1], r[2], r[3]);
          ctx.fillStyle = "rgba(255,255,255," + (0.35 * hgt).toFixed(3) + ")"; ctx.fillRect(r[0], r[1], r[2], r[3]);
          if (city.flags[i] & 4) { ctx.fillStyle = "rgba(20,23,28,.45)"; ctx.fillRect(r[0], r[1], r[2], r[3]); }
        } else {
          ctx.fillStyle = FILL[Math.min(k, 3)]; ctx.fillRect(r[0], r[1], r[2], r[3]);
          if (city.flags[i] & 64) { ctx.strokeStyle = "#666"; ctx.setLineDash([4, 4]); ctx.strokeRect(r[0], r[1], r[2], r[3]); ctx.setLineDash([]); }
          if (r[2] > 70 && (k === KIND.City || k === KIND.Region || (k === KIND.District && r[2] > 140))) {
            ctx.fillStyle = k === KIND.City ? "#c9d1da" : "#7f8994"; ctx.font = (k === KIND.City ? "600 12px" : "11px") + " system-ui";
            ctx.fillText(labelOf(i), r[0] + 4, r[1] + 13, r[2] - 8);
          }
        }
        if (k === KIND.Building && r[2] > 50) { ctx.fillStyle = "#0d0f12"; ctx.font = "10px system-ui"; ctx.fillText(labelOf(i), r[0] + 2, r[1] + 11, r[2] - 4); }
        if (sel.has(i)) { ctx.globalAlpha = 1; ctx.strokeStyle = "#ffb347"; ctx.lineWidth = 2; ctx.strokeRect(r[0] - 1, r[1] - 1, r[2] + 2, r[3] + 2); ctx.lineWidth = 1; }
      }
      ctx.globalAlpha = 1;
      var COLORS = { call: "#ffb347", inherit: "#7fd1ff", use: "#b7c0ca", inject: "#c792ea", event: "#9be37f" };
      arcs.forEach(function (a) {
        var f = byId.get(a.from), t = byId.get(a.to); if (f === undefined || t === undefined) return;
        var rf = rect(f), rt = rect(t);
        ctx.strokeStyle = COLORS[a.kind] || COLORS.use; ctx.lineWidth = Math.min(6, 1 + Math.log2(a.count));
        if (a.uncertain) ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.moveTo(rf[0] + rf[2] / 2, rf[1] + rf[3] / 2); ctx.lineTo(rt[0] + rt[2] / 2, rt[1] + rt[3] / 2); ctx.stroke();
        ctx.setLineDash([]); ctx.lineWidth = 1;
      });
      (scene.marks || []).forEach(function (m) {
        var i = byId.get(m.at); if (i === undefined) return; var r = rect(i);
        ctx.fillStyle = "#ffb347"; ctx.font = "italic 12px system-ui"; ctx.fillText("✦ " + m.text, r[0], r[1] - 4);
      });
    }
    var parts = ["model: " + status.state];
    if (status.counts) parts.push(status.counts.types + " types, " + status.counts.edges + " edges");
    if (status.message) parts.push(status.message);
    parts.push("lens: " + scene.lens, "selected: " + scene.select.length, "arcs: " + arcs.length, lead ? "leading view" : "follower (another view leads)", "gen " + generation);
    $("status").textContent = parts.join("  ·  ");
  }

  // ---- panels -----------------------------------------------------------------------------------
  function line(parent, text, cls) { var d = document.createElement("div"); d.textContent = text; if (cls) d.className = cls; parent.appendChild(d); }
  function showDetails(d) {
    var card = $("card"); card.textContent = ""; card.style.display = "block";
    var h = document.createElement("b"); h.textContent = d.qualifiedName; card.appendChild(h);
    line(card, d.kind + " · " + d.access + (d.modifiers.length ? " · " + d.modifiers.join(" ") : ""), "muted");
    line(card, d.metrics.loc + " lines · " + d.metrics.members + " members" + (d.metrics.complexity !== undefined ? " · complexity " + d.metrics.complexity : ""));
    line(card, d.counts.incoming + " incoming · " + d.counts.outgoing + " outgoing relations");
    if (d.role) line(card, "role: " + d.role.value + " (" + d.role.source + ")", "muted");
    if (d.layer) line(card, "layer: " + d.layer.value + " (" + d.layer.source + ")", "muted");
    d.files.forEach(function (f) { line(card, f.path + ":" + f.start + "–" + f.end, "muted"); });
    var b = document.createElement("button"); b.textContent = "Show code"; b.onclick = function () { scene.open = { symbol: d.id }; requestSource(d.id); userAction("open", d.id); }; card.appendChild(b);
    d.members.slice(0, 40).forEach(function (m) { line(card, m.kind + " " + m.name + " (" + m.loc + ")", "muted"); });
  }
  function showSource(s) {
    var pre = $("codeText"); pre.textContent = ""; $("code").style.display = "block";
    s.text.split("\\n").forEach(function (t, k) {
      var n = s.startLine + k, span = document.createElement("span");
      span.textContent = String(n).padStart(5, " ") + "  " + t + "\\n";
      if (s.highlight && n >= s.highlight.start && n <= s.highlight.end) span.className = "hl";
      pre.appendChild(span);
    });
  }

  window.__codecivitas = { get scene() { return scene; }, get city() { return city; }, get arcs() { return arcs; }, get camera() { return cam; }, pick: pick, rect: rect };
  resize();
  findToken(function (t) {
    if (!t) { $("title").textContent = "This CodeCivitas window belongs to an earlier session, or its address is incomplete."; return; }
    token = t;
    connect();
  });
})();
</script>
</body>
</html>
`;
