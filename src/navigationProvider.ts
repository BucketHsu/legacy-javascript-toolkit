import * as vscode from "vscode";
import { JavaScriptIndexer } from "./javascriptIndexer";
import { isClassAttributeAt } from "./utils";

export class NavigationProvider implements vscode.DefinitionProvider {
  public constructor(private readonly indexer: JavaScriptIndexer) {}

  public provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.ProviderResult<vscode.DefinitionLink[]> {
    if (!vscode.workspace.getConfiguration("legacyJavaScriptToolkit").get<boolean>("enableNavigation", true)) {
      return undefined;
    }
    const symbol = symbolAt(document, position);
    if (!symbol || !isLikelyFunctionCallContext(document, position, symbol)) {
      return undefined;
    }
    const definitions = this.indexer.findDefinitions(symbol.name, symbol.fullName, document.uri);
    if (definitions.length === 0) {
      return undefined;
    }
    return definitions.map((definition) => ({
      originSelectionRange: symbol.range,
      targetUri: definition.uri,
      targetRange: definition.range,
      targetSelectionRange: definition.selectionRange
    }));
  }
}

export interface DocumentSymbolReference {
  name: string;
  fullName: string;
  range: vscode.Range;
}

export function symbolAt(
  document: vscode.TextDocument,
  position: vscode.Position
): DocumentSymbolReference | undefined {
  const wordRange = document.getWordRangeAtPosition(position, /[A-Za-z_$][\w$]*/);
  if (!wordRange) {
    return undefined;
  }
  const name = document.getText(wordRange);
  const line = document.lineAt(position.line).text;
  const beforeEnd = line.slice(0, wordRange.end.character);
  const qualified = /([A-Za-z_$][\w$]*(?:(?:\.|\?\.)[A-Za-z_$][\w$]*)*)$/.exec(beforeEnd)?.[1] ?? name;
  const fullName = qualified.replace(/\?\./g, ".");
  const startCharacter = wordRange.end.character - qualified.length;
  return {
    name,
    fullName,
    range: new vscode.Range(position.line, Math.max(0, startCharacter), position.line, wordRange.end.character)
  };
}

export function isLikelyFunctionCallContext(
  document: vscode.TextDocument,
  position: vscode.Position,
  symbol: DocumentSymbolReference
): boolean {
  const line = document.lineAt(position.line).text;
  const start = symbol.range.start.character;
  const end = symbol.range.end.character;
  if (isClassAttributeAt(line, start, end)) {
    return false;
  }
  const before = line.slice(0, start);
  const languageId = document.languageId;
  if (languageId === "html" || languageId === "jsp") {
    if (before.lastIndexOf("<!--") > before.lastIndexOf("-->")) {
      return false;
    }
    if (/<\/?$/.test(before)) {
      return false;
    }
    return true;
  }
  const trimmed = line.trimStart();
  if (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*")) {
    return false;
  }
  return true;
}
