/**
 * The language of a source file, by its extension. The server names it for the code panel and the view colours the
 * code by it, so both read it from here.
 */

/**
 * The Shiki language of a source file: "csharp", "vb", "fsharp", "xml", "json", "typescript", "tsx", "javascript",
 * "jsx", "vue", "html", or "text" for anything else.
 */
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
    // An Angular template may be an SVG file (`templateUrl: "./chart.component.svg"`).
    case ".svg":
      return "xml";
    case ".json":
      return "json";
    case ".ts":
    case ".mts":
    case ".cts":
      return "typescript";
    case ".tsx":
      return "tsx";
    case ".js":
    case ".mjs":
    case ".cjs":
      return "javascript";
    case ".jsx":
      return "jsx";
    case ".vue":
      return "vue";
    // The template of an Angular component, a second file of its type.
    case ".html":
    case ".htm":
      return "html";
    default:
      return "text";
  }
}

/**
 * Is this the template of a component, a file its type is written in beside its code: HTML, or SVG (both allowed as
 * `templateUrl` of an Angular component)? Such a file is never the main file of its type, and a new one is no source
 * file of its own: a template enters a model only through the code that names it.
 */
export function isTemplatePath(path: string): boolean {
  return /\.(html?|svg)$/i.test(path);
}
