/**
 * The answer to `files.request`: the solution as folders and files (`buildFileTree` in core),
 * made once per model on the first request, in short turns of the event loop (20,000 types: 0.1 to 0.2 s of work), so
 * windows and the agent are served meanwhile. A new analysis brings a new model and so a new tree; a store laid out
 * again from the same model (`relaid`) shares it, since the tree does not depend on the layout.
 */

import { buildFileTreeSteps, type FileTree, type Model } from "@codecivitas/core";
import { runSteps } from "./slices.js";

const trees = new WeakMap<Model, Promise<FileTree>>();

/** The file tree of a model, made on first use; a failed making is tried again on the next request. */
export function fileTreeOf(model: Model): Promise<FileTree> {
  let tree = trees.get(model);
  if (!tree) {
    tree = runSteps(buildFileTreeSteps(model));
    trees.set(model, tree);
    tree.catch(() => trees.delete(model));
  }
  return tree;
}
