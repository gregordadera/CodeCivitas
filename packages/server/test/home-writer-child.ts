// One writer of `home-writers-processes.test.ts`: a process of its own that opens a store of the home and changes it
// `CC_COUNT` times, starting at `CC_START` (ms since 1970) so that the writers run at the same moment. Run from the
// TypeScript source through `src/model-thread-source.cjs`, as the model thread of the tests is.
import { BookmarkStore } from "../src/bookmarks.js";
import { NoteStore } from "../src/orders.js";
import { TodoStore } from "../src/todos.js";
import { ZoningStore } from "../src/zoning.js";

const home = process.env.CC_HOME!;
const solution = process.env.CC_SOLUTION!;
const tag = process.env.CC_TAG!;
const count = Number(process.env.CC_COUNT);
const start = Number(process.env.CC_START);

const bookmarks = BookmarkStore.open(home, solution);
const todos = TodoStore.open(home, solution);
const notes = NoteStore.open(home, solution);
const zoning = ZoningStore.open(home, solution);
while (Date.now() < start) {
  // Both writers begin together.
}
for (let i = 0; i < count; i++) {
  bookmarks.save({ name: `${tag}-${i}`, lens: "relations", select: [], frame: [] });
  todos.save({ target: `T:${tag}${i}`, kind: "review" }, `${tag}${i}`);
  notes.saveLocal({ target: `T:${tag}${i}`, kind: "keep", reason: `Kept on purpose by writer ${tag}.` }, `${tag}${i}`);
  zoning.set({ id: `T:${tag}${i}`, name: `Shop.${tag}${i}`, kind: "class" }, { by: "user" }, { place: "edge" });
}
process.stdout.write(JSON.stringify({ tag, count }) + "\n");
