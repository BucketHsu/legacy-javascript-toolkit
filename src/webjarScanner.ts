import * as fs from "node:fs/promises";
import * as path from "node:path";
import AdmZip from "adm-zip";
import * as vscode from "vscode";
import { MavenArtifact, MavenDependencyResolver } from "./mavenDependencyResolver";
import {
  getTargetSourceCandidate,
  isResourceArtifactId,
  messageOf,
  normalizeFsPath,
  resourcePathMatches
} from "./utils";

const TARGET_EXCLUDE = "{**/node_modules/**,**/dist/**,**/build/**,**/.git/**}";
const MAX_WEBJAR_FILE_SIZE = 2 * 1024 * 1024;
const MAX_DEPENDENCY_JAR_SIZE = 100 * 1024 * 1024;
const RESOURCE_ROOTS = [
  "META-INF/resources/webjars/",
  "META-INF/resources/",
  "static/",
  "public/",
  "resources/"
];

export interface WebjarFile {
  uri: vscode.Uri;
  webjarPath: string;
}

interface WebjarDependency {
  groupId: string;
  artifactId: string;
  version: string;
}

export class WebjarScanner {
  private readonly mavenResolver: MavenDependencyResolver;
  private artifactResolution?: Promise<{ artifacts: MavenArtifact[] }>;

  public constructor(
    private readonly cacheRoot: vscode.Uri,
    private readonly output: vscode.OutputChannel
  ) {
    this.mavenResolver = new MavenDependencyResolver(output);
  }

  public async scan(
    maxFiles: number,
    requestedPaths: ReadonlySet<string> = new Set(),
    existingProjectPaths: ReadonlySet<string> = new Set()
  ): Promise<WebjarFile[]> {
    return this.scanResources("js", maxFiles, requestedPaths, existingProjectPaths);
  }

  public async scanStylesheets(
    maxFiles: number,
    requestedPaths: ReadonlySet<string> = new Set(),
    existingProjectPaths: ReadonlySet<string> = new Set()
  ): Promise<WebjarFile[]> {
    return this.scanResources("css", maxFiles, requestedPaths, existingProjectPaths);
  }

  public resetCache(): void {
    this.artifactResolution = undefined;
  }

  private async scanResources(
    extension: "js" | "css",
    maxFiles: number,
    requestedPaths: ReadonlySet<string>,
    existingProjectPaths: ReadonlySet<string>
  ): Promise<WebjarFile[]> {
    if (maxFiles <= 0) return [];
    const files = new Map<string, WebjarFile>();
    await this.scanTargetOutput(files, maxFiles, extension, existingProjectPaths);
    if (files.size >= maxFiles) {
      return [...files.values()];
    }
    // Dependency CSS is indexed from actual link references to avoid scanning
    // every stylesheet in a large Maven graph when the project does not use it.
    if (extension === "css" && requestedPaths.size === 0) {
      return [...files.values()];
    }

    this.artifactResolution ??= this.mavenResolver.resolveWorkspaceArtifacts();
    const { artifacts } = await this.artifactResolution;
    const jarFiles = new Map<string, WebjarFile>();
    const scanPass = async (filterRequested: ReadonlySet<string>): Promise<void> => {
      for (const artifact of artifacts) {
        if (files.size + jarFiles.size >= maxFiles) {
          break;
        }
        try {
          await this.scanArtifact(artifact, jarFiles, maxFiles - files.size, filterRequested, extension);
        } catch (error) {
          this.output.appendLine(
            `警告：無法掃描 Maven dependency ${artifact.groupId}:${artifact.artifactId}:${artifact.version}（${messageOf(error)}）`
          );
        }
      }
    };

    await scanPass(requestedPaths);
    // Avoid losing all JS dependency assets when one unresolved static script path exists.
    if (extension === "js" && requestedPaths.size > 0 && jarFiles.size === 0 && files.size < maxFiles) {
      await scanPass(new Set());
    }
    for (const [key, value] of jarFiles) {
      files.set(key, value);
    }
    return [...files.values()];
  }

  private async scanTargetOutput(
    files: Map<string, WebjarFile>,
    maxFiles: number,
    extension: "js" | "css",
    existingProjectPaths: ReadonlySet<string>
  ): Promise<void> {
    const normalizedProjectPaths = new Set([...existingProjectPaths].map(normalizeFsPath));
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      for (const glob of targetResourceGlobs(extension)) {
        const matches = await vscode.workspace.findFiles(
          new vscode.RelativePattern(folder, glob),
          TARGET_EXCLUDE,
          maxFiles - files.size
        );
        for (const uri of matches) {
          const sourceCandidate = getTargetSourceCandidate(uri.fsPath);
          if (sourceCandidate && normalizedProjectPaths.has(sourceCandidate)) {
            continue;
          }
          const webjarPath = toPublicResourcePath(uri.path);
          files.set(uri.toString(), { uri, webjarPath });
        }
        if (files.size >= maxFiles) return;
      }
    }
  }

  private async scanArtifact(
    artifact: MavenArtifact,
    files: Map<string, WebjarFile>,
    maxFiles: number,
    requestedPaths: ReadonlySet<string>,
    extension: "js" | "css"
  ): Promise<void> {
    const requested = [...requestedPaths];
    if (requested.length > 0 && !shouldInspectArtifact(artifact, requested)) return;
    if (requested.length === 0 && !isResourceArtifact(artifact)) return;
    const stat = await fs.stat(artifact.jarPath);
    if (stat.size > MAX_DEPENDENCY_JAR_SIZE) {
      this.output.appendLine(`警告：略過超過 100 MB 的 Maven dependency JAR：${artifact.jarPath}`);
      return;
    }
    const zip = new AdmZip(artifact.jarPath);
    for (const entry of zip.getEntries()) {
      if (files.size >= maxFiles) {
        break;
      }
      const entryName = entry.entryName.replace(/\\/g, "/");
      const resource = getDependencyResourcePath(entryName);
      if (entry.isDirectory || !resource || !entryName.toLowerCase().endsWith(`.${extension}`)) {
        continue;
      }
      if (requested.length > 0 && !requested.some((requestedPath) =>
        resourcePathMatches(requestedPath, resource.publicPath)
      )) {
        continue;
      }
      if (entry.header.size > MAX_WEBJAR_FILE_SIZE) {
        this.output.appendLine(`警告：略過過大的 Maven 前端資產：${entryName}`);
        continue;
      }
      const cacheUri = vscode.Uri.joinPath(
        this.cacheRoot,
        "maven-resources",
        artifact.groupId,
        artifact.artifactId,
        artifact.version,
        ...resource.publicPath.split("/")
      );
      if (!(await isFreshCacheFile(cacheUri.fsPath, entry.header.size, stat.mtimeMs))) {
        await vscode.workspace.fs.createDirectory(cacheUri.with({ path: path.posix.dirname(cacheUri.path) }));
        await vscode.workspace.fs.writeFile(cacheUri, entry.getData());
      }
      files.set(cacheUri.toString(), { uri: cacheUri, webjarPath: resource.publicPath });
    }
  }
}

function targetResourceGlobs(extension: "js" | "css"): string[] {
  return [
    `**/target/classes/META-INF/resources/**/*.${extension}`,
    `**/target/classes/static/**/*.${extension}`,
    `**/target/classes/public/**/*.${extension}`,
    `**/target/classes/resources/**/*.${extension}`
  ];
}

function isResourceArtifact(artifact: MavenArtifact): boolean {
  return artifact.groupId === "org.webjars" ||
    artifact.groupId === "org.webjars.npm" ||
    isResourceArtifactId(artifact.artifactId);
}

function shouldInspectArtifact(artifact: MavenArtifact, requestedPaths: string[]): boolean {
  if (artifact.groupId === "org.webjars" || artifact.groupId === "org.webjars.npm") {
    return requestedPaths.some((requestedPath) => {
      const parts = requestedPath.replace(/^\/+/, "").split("/");
      return parts[0].toLowerCase() === "webjars" && parts[1]?.toLowerCase() === artifact.artifactId.toLowerCase();
    });
  }
  const needsClasspathResource = requestedPaths.some((requestedPath) =>
    !requestedPath.replace(/^\/+/, "").toLowerCase().startsWith("webjars/")
  );
  return needsClasspathResource && isResourceArtifactId(artifact.artifactId);
}

async function isFreshCacheFile(filePath: string, expectedSize: number, jarMtimeMs: number): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    return stat.size === expectedSize && stat.mtimeMs >= jarMtimeMs;
  } catch {
    return false;
  }
}

export function parseWebjarDependencies(xml: string): WebjarDependency[] {
  const properties = new Map<string, string>();
  const propertiesBlock = /<properties>([\s\S]*?)<\/properties>/i.exec(xml)?.[1] ?? "";
  for (const match of propertiesBlock.matchAll(/<([\w.-]+)>\s*([^<]+?)\s*<\/\1>/g)) {
    properties.set(match[1], match[2].trim());
  }
  const projectVersion = firstTag(xml, "version");
  if (projectVersion) {
    properties.set("project.version", projectVersion);
    properties.set("pom.version", projectVersion);
  }

  const dependencies: WebjarDependency[] = [];
  for (const match of xml.matchAll(/<dependency>([\s\S]*?)<\/dependency>/gi)) {
    const block = match[1];
    const groupId = firstTag(block, "groupId") ?? "";
    if (groupId !== "org.webjars" && groupId !== "org.webjars.npm") {
      continue;
    }
    const artifactId = firstTag(block, "artifactId") ?? "";
    const rawVersion = firstTag(block, "version") ?? "";
    const version = resolveProperties(rawVersion, properties);
    if (artifactId && version && !version.includes("${")) {
      dependencies.push({ groupId, artifactId, version });
    }
  }
  return dependencies;
}

function firstTag(xml: string, name: string): string | undefined {
  return new RegExp(`<${name}>\\s*([^<]+?)\\s*</${name}>`, "i").exec(xml)?.[1].trim();
}

function resolveProperties(value: string, properties: Map<string, string>): string {
  let resolved = value;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const next = resolved.replace(/\$\{([^}]+)}/g, (whole, name: string) => properties.get(name) ?? whole);
    if (next === resolved) {
      break;
    }
    resolved = next;
  }
  return resolved;
}

export function getDependencyResourcePath(entryName: string): { publicPath: string } | undefined {
  for (const root of RESOURCE_ROOTS) {
    if (!entryName.startsWith(root)) continue;
    const relative = entryName.slice(root.length);
    if (!relative || relative.startsWith("/") || relative.split("/").includes("..")) return undefined;
    return {
      publicPath: root === "META-INF/resources/webjars/" ? `webjars/${relative}` : relative
    };
  }
  return undefined;
}

function toPublicResourcePath(value: string): string {
  const normalized = value.replace(/\\/g, "/");
  for (const marker of [
    "/target/classes/META-INF/resources/webjars/",
    "/target/classes/META-INF/resources/",
    "/target/classes/static/",
    "/target/classes/public/",
    "/target/classes/resources/"
  ]) {
    const index = normalized.indexOf(marker);
    if (index < 0) continue;
    const relative = normalized.slice(index + marker.length);
    return marker.includes("/webjars/") ? `webjars/${relative}` : relative;
  }
  return normalized;
}
