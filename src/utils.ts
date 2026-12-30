export const DEFAULT_EXCLUDE_GLOBS = [
  "**/node_modules/**",
  "**/target/**",
  "**/dist/**",
  "**/build/**",
  "**/.git/**",
  "**/.idea/**",
  "**/.vscode/**",
  "**/coverage/**"
];

const RESOURCE_ARTIFACT_PATTERN = /(?:^|[-_.])(frontend|webapp|webjar|assets|static|ui|react|theme)(?:[-_.]|$)/i;
const KNOWN_ASSET_ROOTS = new Set([
  "js",
  "javascript",
  "script",
  "scripts",
  "css",
  "style",
  "styles",
  "static",
  "public",
  "assets",
  "resources",
  "webjars",
  "images",
  "img",
  "fonts",
  "vendor",
  "lib"
]);
const TARGET_RESOURCE_PATTERN = /\/target\/classes\/(META-INF\/resources|static|public|resources)\/(.+)$/;

export function isResourceArtifactId(artifactId: string): boolean {
  return RESOURCE_ARTIFACT_PATTERN.test(artifactId);
}

export function decodeUtf8(bytes: Uint8Array): string {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (text.includes("\u0000")) {
    throw new Error("檔案含有 NUL 字元，可能不是 UTF-8");
  }
  return text;
}

export function normalizeFsPath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/^[A-Za-z]:/, (drive) => drive.toLowerCase());
}

export function toCombinedGlob(patterns: readonly string[]): string | undefined {
  const valid = patterns.map((pattern) => pattern.trim()).filter(Boolean);
  if (valid.length === 0) {
    return undefined;
  }
  return valid.length === 1 ? valid[0] : `{${valid.join(",")}}`;
}

export function matchesExcludeGlobs(filePath: string, patterns: readonly string[]): boolean {
  const normalized = normalizeFsPath(filePath);
  for (const rawPattern of patterns) {
    const pattern = rawPattern.trim().replace(/\\/g, "/");
    if (!pattern) {
      continue;
    }
    if (globToRegExp(pattern).test(normalized)) {
      return true;
    }
  }
  return false;
}

function globToRegExp(pattern: string): RegExp {
  let source = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (character === "*") {
      if (pattern[index + 1] === "*") {
        if (pattern[index + 2] === "/") {
          source += "(?:.*/)?";
          index += 2;
        } else {
          source += ".*";
          index += 1;
        }
      } else {
        source += "[^/]*";
      }
    } else if (character === "?") {
      source += "[^/]";
    } else if (/[.+^$()|[\]{}\\]/.test(character)) {
      source += `\\${character}`;
    } else {
      source += character;
    }
  }
  const prefix = pattern.startsWith("/") || pattern.startsWith("**/") ? "^" : "(?:^|/)";
  return new RegExp(`${prefix}${source}$`, "i");
}

export function resourcePathMatches(requestedPath: string, candidatePath: string): boolean {
  const requested = requestedPath.replace(/\\/g, "/").replace(/^\/+/, "").split("/");
  const candidate = candidatePath.replace(/\\/g, "/").replace(/^\/+/, "").split("/");
  if (requested.join("/") === candidate.join("/")) {
    return true;
  }
  if (
    requested.length < 3 ||
    candidate.length < requested.length ||
    requested[0].toLowerCase() !== "webjars" ||
    candidate[0].toLowerCase() !== "webjars" ||
    requested[1].toLowerCase() !== candidate[1].toLowerCase()
  ) {
    return false;
  }
  return candidate.slice(-(requested.length - 2)).join("/") === requested.slice(2).join("/");
}

export function stripLeadingContextSegment(cleanPath: string): string | undefined {
  const trimmed = cleanPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const slashIndex = trimmed.indexOf("/");
  if (slashIndex <= 0) {
    return undefined;
  }
  const firstSegment = trimmed.slice(0, slashIndex).toLowerCase();
  if (KNOWN_ASSET_ROOTS.has(firstSegment)) {
    return undefined;
  }
  const rest = trimmed.slice(slashIndex + 1);
  return rest.includes("/") ? rest : undefined;
}

export function getTargetSourceCandidate(targetFsPath: string): string | undefined {
  const normalized = normalizeFsPath(targetFsPath);
  const match = TARGET_RESOURCE_PATTERN.exec(normalized);
  if (!match) {
    return undefined;
  }
  return `${normalized.slice(0, match.index)}/src/main/resources/${match[1]}/${match[2]}`;
}

export function stripHtmlComments(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\r\n]/g, " "));
}

export function normalizeAssetSource(rawSource: string): string {
  let value = rawSource.trim();
  const cUrlMatch = /^<c:url\b[^>]*\bvalue\s*=\s*(["'])(.*?)\1[^>]*\/?>$/i.exec(value);
  if (cUrlMatch) {
    value = cUrlMatch[2].trim();
  }
  value = value
    .replace(/^\$\{\s*pageContext\.request\.contextPath\s*}/i, "")
    .replace(/^<%=\s*request\.getContextPath\(\s*\)\s*%>/i, "");
  return value.split(/[?#]/, 1)[0].replace(/\\/g, "/");
}

export function extractStaticThymeleafUrl(rawValue: string | undefined): string | undefined {
  if (!rawValue) {
    return undefined;
  }
  const match = /^@\{([\s\S]+)}$/.exec(rawValue.trim());
  if (!match) {
    return undefined;
  }
  const pathOnly = match[1].split(/[?(]/, 1)[0].trim();
  if (!pathOnly || pathOnly.includes("$") || pathOnly.includes("{")) {
    return undefined;
  }
  return pathOnly;
}

export function isClassAttributeAt(text: string, start: number, end: number): boolean {
  const quoted = /(?:^|\s)(?:th:classappend|th:class|className|class)\s*=\s*(["'])([\s\S]*?)\1/gi;
  let match: RegExpExecArray | null;
  while ((match = quoted.exec(text)) !== null) {
    const quoteIndex = match.index + match[0].indexOf(match[1]);
    const valueStart = quoteIndex + 1;
    if (start >= valueStart && end <= valueStart + match[2].length) {
      return !insideDynamicExpression(match[2], start - valueStart);
    }
  }
  const unquoted = /(?:^|\s)(?:th:classappend|th:class|className|class)\s*=\s*([^\s>"']+)/gi;
  while ((match = unquoted.exec(text)) !== null) {
    const valueStart = match.index + match[0].lastIndexOf(match[1]);
    if (start >= valueStart && end <= valueStart + match[1].length) {
      return !insideDynamicExpression(match[1], start - valueStart) &&
        !/^(?:\$\{|#\{|\*\{|<%)/.test(match[1]);
    }
  }
  return false;
}

export function insideDynamicExpression(value: string, offset: number): boolean {
  let scriptlet = false;
  const braceStack: boolean[] = [];
  for (let index = 0; index < offset && index < value.length; index += 1) {
    if (scriptlet) {
      if (value[index] === "%" && value[index + 1] === ">") {
        scriptlet = false;
        index += 1;
      }
      continue;
    }
    if (value[index] === "<" && value[index + 1] === "%") {
      scriptlet = true;
      index += 1;
      continue;
    }
    if ((value[index] === "$" || value[index] === "#" || value[index] === "*") && value[index + 1] === "{") {
      braceStack.push(true);
      index += 1;
      continue;
    }
    if (value[index] === "{" && braceStack.length > 0) {
      braceStack.push(false);
    } else if (value[index] === "}" && braceStack.length > 0) {
      braceStack.pop();
    }
  }
  return scriptlet || braceStack.length > 0;
}

export async function runInBatches<T>(items: T[], size: number, task: (item: T) => Promise<void>): Promise<void> {
  for (let index = 0; index < items.length; index += size) {
    await Promise.all(items.slice(index, index + size).map(task));
  }
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
