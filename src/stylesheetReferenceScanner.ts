import * as path from "node:path";
import * as vscode from "vscode";
import { exists } from "./projectDetector";
import {
  decodeUtf8,
  DEFAULT_EXCLUDE_GLOBS,
  extractStaticThymeleafUrl,
  messageOf,
  normalizeAssetSource,
  stripHtmlComments,
  stripLeadingContextSegment,
  toCombinedGlob
} from "./utils";

const DOCUMENT_GLOB = "**/*.{html,htm,jsp,jspx,tag,tagx}";
const MAX_DOCUMENT_SIZE = 2 * 1024 * 1024;

export interface StylesheetReference {
  documentUri: vscode.Uri;
  source: string;
  order: number;
  resolvedUri?: vscode.Uri;
  dependencyPath?: string;
}

export class StylesheetReferenceScanner {
  public constructor(private readonly output: vscode.OutputChannel) {}

  public async scan(maxDocuments = 2000): Promise<StylesheetReference[]> {
    const references: StylesheetReference[] = [];
    const excludeGlobs = vscode.workspace.getConfiguration("legacyJavaScriptToolkit")
      .get<string[]>("excludeGlobs", DEFAULT_EXCLUDE_GLOBS);
    const exclude = toCombinedGlob(excludeGlobs);
    const suffixCache = new Map<string, vscode.Uri[]>();

    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const documents = await vscode.workspace.findFiles(
        new vscode.RelativePattern(folder, DOCUMENT_GLOB),
        exclude,
        maxDocuments
      );
      for (const documentUri of documents) {
        try {
          const bytes = await vscode.workspace.fs.readFile(documentUri);
          if (bytes.byteLength > MAX_DOCUMENT_SIZE) {
            this.output.appendLine(`警告：略過超過 2 MB 的文件：${documentUri.fsPath}`);
            continue;
          }
          const text = decodeUtf8(bytes);
          const sources = extractStylesheetSources(text);
          for (let order = 0; order < sources.length; order += 1) {
            references.push(await this.resolve(folder, documentUri, sources[order], order, exclude, suffixCache));
          }
        } catch (error) {
          this.output.appendLine(`警告：無法掃描 stylesheet href：${documentUri.fsPath}（${messageOf(error)}）`);
        }
      }
    }
    return references;
  }

  private async resolve(
    folder: vscode.WorkspaceFolder,
    documentUri: vscode.Uri,
    source: string,
    order: number,
    exclude: string | undefined,
    suffixCache: Map<string, vscode.Uri[]>
  ): Promise<StylesheetReference> {
    const cleanSource = normalizeAssetSource(source);
    const reference: StylesheetReference = { documentUri, source, order };
    if (/^\/?webjars\//i.test(cleanSource)) {
      reference.dependencyPath = cleanSource.replace(/^\/+/, "");
      return reference;
    }
    if (!cleanSource || /^(?:https?:)?\/\//i.test(cleanSource) || /^(?:data|javascript):/i.test(cleanSource)) {
      return reference;
    }
    if (/[<%]|\$\{/.test(cleanSource)) return reference;

    if (!cleanSource.startsWith("/")) {
      const candidate = vscode.Uri.joinPath(documentUri, "..", ...cleanSource.split("/"));
      if (await exists(candidate)) {
        reference.resolvedUri = candidate;
        return reference;
      }
    }

    const suffix = cleanSource.replace(/^\/+/, "");
    if (!suffix || suffix.split("/").includes("..")) return reference;
    const stripped = stripLeadingContextSegment(suffix);
    if (stripped && /^webjars\//i.test(stripped)) {
      reference.dependencyPath = stripped;
      return reference;
    }

    const exactMatches = await cachedFindFiles(folder, suffix, exclude, suffixCache);
    reference.resolvedUri = selectBestMatch(exactMatches, documentUri, suffix);
    if (!reference.resolvedUri && stripped) {
      const strippedMatches = await cachedFindFiles(folder, stripped, exclude, suffixCache);
      reference.resolvedUri = selectBestMatch(strippedMatches, documentUri, stripped);
      if (!reference.resolvedUri) {
        reference.dependencyPath = stripped;
      }
      return reference;
    }
    if (!reference.resolvedUri) reference.dependencyPath = suffix;
    return reference;
  }
}

export function extractStylesheetSources(text: string): string[] {
  const sources: string[] = [];
  const cleaned = stripHtmlComments(text);
  const linkPattern = /<link\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkPattern.exec(cleaned)) !== null) {
    const attributes = match[1];
    const rel = /(?:^|\s)rel\s*=\s*(["'])(.*?)\1/i.exec(attributes)?.[2]?.trim().toLowerCase();
    const nativeSource = /(?:^|\s)href\s*=\s*(["'])(.*?)\1/i.exec(attributes)?.[2]?.trim();
    const thymeleafSource = /(?:^|\s)th:href\s*=\s*(["'])(.*?)\1/i.exec(attributes)?.[2]?.trim();
    const staticSource = extractStaticThymeleafUrl(thymeleafSource);
    const source = staticSource ?? nativeSource;
    if (source && (rel?.split(/\s+/).includes("stylesheet") || /\.css(?:[?#]|$)/i.test(source))) {
      sources.push(source);
    }
  }
  return sources;
}

async function cachedFindFiles(
  folder: vscode.WorkspaceFolder,
  suffix: string,
  exclude: string | undefined,
  cache: Map<string, vscode.Uri[]>
): Promise<vscode.Uri[]> {
  const cacheKey = `${folder.uri.toString()}::${suffix}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;
  const matches = await vscode.workspace.findFiles(
    new vscode.RelativePattern(folder, `**/${escapeGlobPath(suffix)}`),
    exclude,
    20
  );
  cache.set(cacheKey, matches);
  return matches;
}

function selectBestMatch(matches: vscode.Uri[], documentUri: vscode.Uri, suffix: string): vscode.Uri | undefined {
  if (matches.length === 0) return undefined;
  const pageDirectory = path.dirname(documentUri.fsPath);
  return [...matches].sort((left, right) => {
    const leftScore = commonPrefixLength(pageDirectory, left.fsPath) + (left.path.endsWith(suffix) ? 1000 : 0);
    const rightScore = commonPrefixLength(pageDirectory, right.fsPath) + (right.path.endsWith(suffix) ? 1000 : 0);
    return rightScore - leftScore;
  })[0];
}

function commonPrefixLength(left: string, right: string): number {
  let index = 0;
  while (index < left.length && index < right.length && left[index] === right[index]) index += 1;
  return index;
}

function escapeGlobPath(value: string): string {
  return value.replace(/[\[\]{}*?]/g, (character) => `[${character}]`);
}
