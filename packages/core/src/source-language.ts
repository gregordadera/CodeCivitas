/**
 * The language of a source file, by its extension. The server names it for the code panel and the view colours the
 * code by it, so both read it from here.
 */

/** The Shiki language of a source file: "csharp", "vb", "fsharp", "xml", "json", or "text" for anything else. */
export function languageOfPath(path: string): string {
  const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
  const dot = name.lastIndexOf(".");
  // Like a path's extension: a leading dot names a hidden file, not an extension.
  switch (dot > 0 ? name.slice(dot).toLowerCase() : "") {
    case ".cs":
      return "csharp";
    case ".vb":
      return "vb";
    case ".fs":
      return "fsharp";
    case ".xaml":
    case ".csproj":
    case ".xml":
      return "xml";
    case ".json":
      return "json";
    default:
      return "text";
  }
}
