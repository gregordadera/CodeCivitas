// The shared server of the fake AICB, to which `aicb mcp` with AICB_SHARED=1 mediates. One process
// on a named pipe (a Unix socket elsewhere), started by the first mediator (fake-aicb.mjs with AICB_SHARED=1 and
// FAKE_AICB_SHARED_PIPE), never its child. It numbers the connections, knows which connection uses which solution,
// and answers close_session with the number of other connections that still use it.
//
// One JSON object per line. A mediator sends {id, op, ...} and gets {id, ...} back:
//   hello {version}  -> {serverPid, connection, version}   (the mediator works alone when the version differs)
//   use {solution}   -> {}                                  (a call of this connection named the solution)
//   close {solution} -> {otherConnections}                  (this connection's use ends)
// It ends FAKE_AICB_SERVER_LINGER_MS (default 1000) after its last connection went, so a test leaves no process; a
// test ends it earlier by its process ID, which is what the mediators then end with (exit code 2).

import { unlinkSync } from "node:fs";
import { connect, createServer } from "node:net";

const pipe = process.argv[2];
const version = process.env.FAKE_AICB_VERSION ?? "0.5.530.155+0123abc";
const linger = Number(process.env.FAKE_AICB_SERVER_LINGER_MS ?? 1000);
/** Per solution: the connections that use it. */
const users = new Map();
let next = 1;
let open = 0;
let lingerTimer = null;

const server = createServer((socket) => {
  open++;
  if (lingerTimer) clearTimeout(lingerTimer);
  lingerTimer = null;
  const connection = next++;
  let pending = "";
  const answer = (id, body) => socket.write(JSON.stringify({ id, ...body }) + "\n");
  socket.on("data", (chunk) => {
    const lines = (pending + chunk.toString("utf8")).split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim() === "") continue;
      const m = JSON.parse(line);
      if (m.op === "hello") answer(m.id, { serverPid: process.pid, connection, version });
      else if (m.op === "use") {
        const set = users.get(m.solution) ?? new Set();
        set.add(connection);
        users.set(m.solution, set);
        answer(m.id, {});
      } else if (m.op === "close") {
        const set = users.get(m.solution) ?? new Set();
        set.delete(connection);
        if (set.size === 0) users.delete(m.solution);
        answer(m.id, { otherConnections: set.size });
      } else answer(m.id, { error: `unknown op ${m.op}` });
    }
  });
  const gone = () => {
    socket.removeAllListeners("close");
    for (const [solution, set] of users) {
      set.delete(connection);
      if (set.size === 0) users.delete(solution);
    }
    open--;
    if (open === 0) lingerTimer = setTimeout(() => process.exit(0), linger);
  };
  socket.on("close", gone);
  socket.on("error", () => {});
});

// Another mediator started a server first: this one is not needed. A Unix socket left by a server that was killed is
// removed first (a named pipe of Windows goes with its process).
server.on("error", (e) => {
  if (e.code !== "EADDRINUSE" || process.platform === "win32") process.exit(0);
  const probe = connect(pipe);
  probe.on("connect", () => process.exit(0));
  probe.on("error", () => {
    try {
      unlinkSync(pipe);
    } catch {
      process.exit(0);
    }
    server.listen(pipe);
  });
});
server.listen(pipe);
// Nobody came: ended as after the last connection.
lingerTimer = setTimeout(() => process.exit(0), Math.max(linger, 10_000));
