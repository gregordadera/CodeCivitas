// Entry of the window page that the server serves. Built with `pnpm --filter @codecivitas/view bundle`.
// `?guide=` (served under /view/, without the token): the practice tab of the interface guide, on the practice city
// beside the page and without a socket (`practice.ts`).
// Otherwise the window first finds the token of its server and takes it out of the address (`window-access.ts`).
import { practiceOf } from "../src/app/guide-practice.js";
import { startWindow } from "../src/app/window.js";
import { enterWindow } from "../src/app/window-access.js";

const practice = practiceOf(location.search);
if (practice) void import("./practice.js").then((page) => page.startPractice(practice));
else void enterWindow(document, (token) => startWindow(document, { token }));
