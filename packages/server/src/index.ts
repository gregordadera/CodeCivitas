/**
 * @codecivitas/server: MCP server (stdio) for the host, model store, HTTP + WebSocket on the loopback
 * interface for the window, model file watching, source delivery.
 *
 * Boundaries: depends on @codecivitas/core only; layout and arc aggregation come from there. Holds the model;
 * the view gets the city package and asks for arcs, details and source text through the protocol in
 * core/protocol.ts.
 *
 * Security: loopback only, random port, random token in the URL, Host and Origin checks,
 * source paths restricted to the solution directory.
 */
export * from "./tools.js";
export { CodeCivitasServer, modelPathIn, SERVER_VERSION, type ServerOptions } from "./app.js";
export { jumpInputProblem, JUMP_LINE_MAX, JUMP_PATH_MAX, pathInside, type EditorJumpInput, type EditorJumpResult } from "./app/editor-jump.js";
export {
  checkTourFolder,
  LINK_MESSAGE as TOURS_LINK_MESSAGE,
  readTourFile,
  TOUR_FILE_BYTES,
  toursDirOf,
  type TourFolderCheck,
} from "./tour-files.js";
export { createMcpServer } from "./mcp.js";
export { launchDetached } from "./detached.js";
export { MCP_CLOSE_MS, stopOnce } from "./stop.js";
export { crashText, CRASH_EXIT_CODE, errorKind, installCrashNet, type CrashMode, type CrashNet } from "./crash.js";
export { findRecipe, RECIPES, recipeSkill, recipeText, recipeUri, type Recipe } from "./recipes.js";
export { ViewHub, type ShowOutcome, type ViewConnection } from "./hub.js";
export { DEFAULT_PORT, LocalEndpoint, type HttpOptions } from "./http.js";
export { BookmarkStore, BookmarkError, bookmarkPathFor, BOOKMARKS_SCHEMA, cleanBookmark, type SharedBookmarks } from "./bookmarks.js";
export {
  BOOKMARK_FILE,
  BOOKMARK_FILE_BYTES,
  BookmarkFileError,
  bookmarkFileOf,
  bookmarkFileText,
  bookmarkFileToWrite,
  readBookmarkFile,
  readBookmarkText,
  repositoryBookmarks,
  writeBookmarkFile,
  type BookmarkFileRead,
  type BookmarkFileText,
} from "./bookmark-file.js";
export { bookmarkLookLines } from "./bookmark-look.js";
export { planKey, planPathFor, readPlan, writePlan } from "./plans.js";
export {
  ZoningStore,
  ZoningError,
  zoningEntriesOf,
  zoningPathFor,
  zoningSnapshot,
  ZONING_SCHEMA,
  type ZoningAuthor,
  type ZoningChange,
  type ZoningEntry,
  type ZoningSnapshot,
} from "./zoning.js";
export { zoningLook } from "./zoning-look.js";
export {
  idNamesAbsolutePath,
  namesAbsolutePath,
  readZoningFile,
  readZoningText,
  repositoryZoningSeed,
  writeZoningFile,
  zoningFileOf,
  zoningFileText,
  zoningFileToWrite,
  zoningFolderOf,
  landPlaceOf,
  landNameOf,
  zoningSolutionName,
  ZoningFileError,
  ZONING_FILE,
  ZONING_FILE_BYTES,
  type ZoningFileRead,
  type ZoningFileText,
} from "./zoning-file.js";
export {
  gitRootOf,
  RepositoryFilesWatch,
  repositoryFileStamp,
  shareBookmarks,
  shareFilesOf,
  shareFilesStamp,
  shareZoning,
  type BookmarkShare,
  type NotWritten,
  type ZoningShare,
} from "./share-files.js";
export {
  baseLandFile,
  entryNameOf,
  entryNameSlug,
  LAND_FILE_DIR,
  namedLandFile,
  type LandFileKind,
  type LandPlace,
} from "./land-files.js";
export { CityPlanning, PLANNING_ACTIVE_MS, type Proposal, type ProposeResult } from "./planning.js";
export {
  aboutTokens,
  candidatesOf,
  estimateTokens,
  isUncertain,
  surveyBatch,
  TOKENS_PER_ITEM,
  type Candidates,
  type SurveyBatch,
} from "./survey.js";
export {
  ProposalStore,
  ProposalError,
  proposalsPathFor,
  PROPOSALS_SCHEMA,
  type ProposalAuthor,
  type ProposalState,
  type StoredProposal,
} from "./proposals.js";
export { acceptProposal, type Acceptance, type StepCheck } from "./acceptance.js";
export { proposalLook } from "./proposal-look.js";
export { keyPathOf, solutionKeyOf, ModelStore, modelOfBytes, StoreError, type SearchHit, type StoreOptions } from "./store.js";
export {
  readSolution,
  parseSln,
  parseSlnf,
  parseSlnx,
  siteModel,
  solutionDirOf,
  type SolutionFilter,
  type SolutionInfo,
  type SolutionProject,
} from "./solution.js";
