import * as vscode from "vscode";
import { CssClassDefinition, CssClassIndexer } from "./cssClassIndexer";
import { isClassAttributeAt } from "./utils";

export interface CssClassReference {
  name: string;
  range: vscode.Range;
}

export class CssClassDefinitionProvider implements vscode.DefinitionProvider {
  public constructor(private readonly indexer: CssClassIndexer) {}

  public provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.ProviderResult<vscode.DefinitionLink[]> {
    if (!isEnabled()) return undefined;
    const reference = cssClassReferenceAt(document, position);
    if (!reference) return undefined;
    const definitions = this.indexer.findDefinitions(reference.name, document.uri);
    if (definitions.length === 0) return undefined;
    return definitions.map((definition) => ({
      originSelectionRange: reference.range,
      targetUri: definition.uri,
      targetRange: definition.range,
      targetSelectionRange: definition.selectionRange
    }));
  }
}

export class CssClassHoverProvider implements vscode.HoverProvider {
  public constructor(private readonly indexer: CssClassIndexer) {}

  public provideHover(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.ProviderResult<vscode.Hover> {
    if (!isEnabled()) return undefined;
    const reference = cssClassReferenceAt(document, position);
    if (!reference) return undefined;
    const definitions = this.indexer.findDefinitions(reference.name, document.uri);
    if (definitions.length === 0) return undefined;

    const markdown = new vscode.MarkdownString();
    markdown.isTrusted = false;
    definitions.slice(0, 6).forEach((definition, index) => {
      if (index > 0) markdown.appendMarkdown("\n\n---\n\n");
      appendDefinition(markdown, definition);
    });
    if (definitions.length > 6) markdown.appendMarkdown(`\n\n另有 ${definitions.length - 6} 個同名 class 定義。`);
    return new vscode.Hover(markdown, reference.range);
  }
}

export function cssClassReferenceAt(document: vscode.TextDocument, position: vscode.Position): CssClassReference | undefined {
  const wordRange = document.getWordRangeAtPosition(position, /-?[_a-zA-Z][\w-]*/);
  if (!wordRange) return undefined;
  const line = document.lineAt(position.line).text;
  const name = document.getText(wordRange);
  const script = isScriptLanguage(document.languageId);
  if (script && line.trimStart().startsWith("//")) return undefined;

  const context = buildWindow(document, position.line, wordRange.start.character, wordRange.end.character);
  if (isClassAttributeAt(context.text, context.start, context.end)) return { name, range: wordRange };
  if (!script || !quotedSpanAt(line, wordRange.start.character)) return undefined;

  const prefix = context.text.slice(Math.max(0, context.start - 500), context.start);
  if (hasUnclosedCall(prefix, /\.classList\.(?:add|remove|toggle|contains|replace)\s*\(/i) ||
      hasUnclosedCall(prefix, /\.(?:addClass|removeClass|toggleClass|hasClass)\s*\(/i) ||
      hasUnclosedCall(prefix, /\.getElementsByClassName\s*\(/i) ||
      hasUnclosedCall(prefix, /\.setAttribute\s*\(\s*(["'])class\1\s*,/i)) {
    return { name, range: wordRange };
  }
  if (/\.className\s*\+?=(?!=)\s*[^;\n]*$/i.test(prefix)) {
    return { name, range: wordRange };
  }
  if (line[wordRange.start.character - 1] === "." &&
      hasUnclosedCall(prefix, /(?:querySelectorAll|querySelector|matches|closest|\$|jQuery)\s*\(/i)) {
    return { name, range: wordRange };
  }
  return undefined;
}

function buildWindow(
  document: vscode.TextDocument,
  lineNumber: number,
  startChar: number,
  endChar: number
): { text: string; start: number; end: number } {
  if (typeof document.lineCount !== "number") {
    return { text: document.lineAt(lineNumber).text, start: startChar, end: endChar };
  }
  const fromLine = Math.max(0, lineNumber - 15);
  const toLine = Math.min(document.lineCount - 1, lineNumber + 5);
  const parts: string[] = [];
  let offset = 0;
  let start = startChar;
  for (let current = fromLine; current <= toLine; current += 1) {
    const text = document.lineAt(current).text;
    if (current === lineNumber) {
      start = offset + startChar;
    }
    parts.push(text);
    offset += text.length + 1;
  }
  return { text: parts.join("\n"), start, end: start + (endChar - startChar) };
}

function hasUnclosedCall(prefix: string, callPattern: RegExp): boolean {
  const global = new RegExp(callPattern.source, callPattern.flags.includes("g") ? callPattern.flags : `${callPattern.flags}g`);
  let lastEnd = -1;
  let match: RegExpExecArray | null;
  while ((match = global.exec(prefix)) !== null) {
    lastEnd = match.index + match[0].length;
  }
  if (lastEnd < 0) return false;
  let depth = 1;
  let quote = "";
  for (let index = lastEnd; index < prefix.length; index += 1) {
    const character = prefix[index];
    if (quote) {
      if (character === "\\") index += 1;
      else if (character === quote) quote = "";
      continue;
    }
    if (character === "\"" || character === "'" || character === "`") {
      quote = character;
    } else if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth -= 1;
      if (depth === 0) return false;
    }
  }
  return depth > 0;
}

function quotedSpanAt(line: string, offset: number): boolean {
  let quote = "";
  let start = -1;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (!quote) {
      if (character === "\"" || character === "'" || character === "`") {
        quote = character;
        start = index;
      }
    } else if (character === "\\") {
      index += 1;
    } else if (character === quote) {
      if (offset > start && offset < index) return true;
      quote = "";
      start = -1;
    }
  }
  return Boolean(quote && offset > start);
}

function isScriptLanguage(languageId: string): boolean {
  return languageId === "javascript" || languageId === "javascriptreact" ||
    languageId === "typescript" || languageId === "typescriptreact";
}

function appendDefinition(markdown: vscode.MarkdownString, definition: CssClassDefinition): void {
  const rule = definition.ruleText.length > 2500 ? `${definition.ruleText.slice(0, 2500)}\n/* ... */` : definition.ruleText;
  markdown.appendCodeblock(rule, "css");
  const source = vscode.workspace.asRelativePath(definition.uri, false).replace(/\\/g, "/");
  markdown.appendMarkdown(`來源：\`${source.replace(/`/g, "\\`")}:${definition.selectionRange.start.line + 1}\`（${definition.sourceType}）`);
}

function isEnabled(): boolean {
  return vscode.workspace.getConfiguration("legacyJavaScriptToolkit").get<boolean>("enableCssClassNavigation", true);
}
