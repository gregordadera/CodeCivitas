// Entry of the window page that the server serves. Built with `pnpm --filter @codecivitas/view bundle`.
// `?guide=` (served under /view/, without the token): the practice tab of the interface guide, on the practice city
// beside the page and without a socket (`practice.ts`).
import { practiceOf } from "../src/app/guide-practice.js";
import { startWindow } from "../src/app/window.js";

const practice = practiceOf(location.search);
if (practice) void import("./practice.js").then((page) => page.startPractice(practice));
else startWindow();
