const assert = require("node:assert/strict");
const Module = require("node:module");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

class Position {
  constructor(line, character) {
    this.line = line;
    this.character = character;
  }
}

class Range {
  constructor(startLine, startCharacter, endLine, endCharacter) {
    this.start = new Position(startLine, startCharacter);
    this.end = new Position(endLine, endCharacter);
  }
}

const vscodeMock = {
  Range,
  RelativePattern: class RelativePattern {
    constructor(base, pattern) {
      this.base = base;
      this.pattern = pattern;
    }
  },
  Uri: {
    file(fsPath) {
      return { fsPath, path: fsPath, toString: () => `file://${fsPath}` };
    }
  },
  workspace: {}
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "vscode") return vscodeMock;
  return originalLoad.call(this, request, parent, isMain);
};

const { parseFunctionDefinitions } = require("../out/javascriptIndexer");
const { isLikelyFunctionCallContext, symbolAt } = require("../out/navigationProvider");
const { parseCssClassDefinitions } = require("../out/cssClassIndexer");
const { cssClassReferenceAt } = require("../out/cssClassProvider");
const { analyzeJsconfig } = require("../out/jsconfigUpdater");
const { extractScriptSources } = require("../out/scriptReferenceScanner");
const { extractStylesheetSources } = require("../out/stylesheetReferenceScanner");
const { getDependencyResourcePath, parseWebjarDependencies } = require("../out/webjarScanner");
const {
  extractLocalRepositoryFromSettings,
  MavenDependencyResolver,
  parseRawPom,
  selectSnapshotFile
} = require("../out/mavenDependencyResolver");
const {
  getTargetSourceCandidate,
  insideDynamicExpression,
  matchesExcludeGlobs,
  normalizeAssetSource,
  resourcePathMatches,
  stripLeadingContextSegment
} = require("../out/utils");

const source = `
/**
 * Query a user.
 * @param {string} id user id
 * @returns {string} name
 */
function declared(id) {}
const expressed = function (value) {};
const arrow = value => value;
const service = {
  objectMethod(id) { return id; }
};
MyApp.util.assigned = function (id) {};
window.globalFunction = function () {};
$.fn.myPlugin = function (options) {};
class UserService {
  classMethod(id) { return id; }
  fieldArrow = (id) => id;
}
const createWidget = () => {
  const setEndpoint = (url) => url;
  return { setEndpoint };
};
`;

const definitions = parseFunctionDefinitions(vscodeMock.Uri.file("/workspace/sample.js"), source, "project");
const byFullName = new Map(definitions.map((definition) => [definition.fullName, definition]));

for (const expected of [
  "declared",
  "expressed",
  "arrow",
  "service.objectMethod",
  "MyApp.util.assigned",
  "window.globalFunction",
  "$.fn.myPlugin",
  "UserService.classMethod",
  "UserService.fieldArrow",
  "createWidget",
  "setEndpoint"
]) {
  assert.ok(byFullName.has(expected), `missing definition: ${expected}`);
}
assert.match(byFullName.get("declared").jsdoc, /@returns/);

assert.deepEqual(
  extractScriptSources(
    '<!-- <script src="/js/commented.js"></script> -->' +
    '<script th:src="@{/js/buttonbar.js(v=${version})}" src="../../js/buttonbar.js"></script>' +
    '<script src="${pageContext.request.contextPath}/js/page.js?v=1"></script>' +
    '<script src="<c:url value=\'/js/legacy.js\'/>"></script>'
  ),
  ["/js/buttonbar.js", "${pageContext.request.contextPath}/js/page.js?v=1", "<c:url value='/js/legacy.js'/>"]
);
assert.equal(normalizeAssetSource("${pageContext.request.contextPath}/js/page.js?v=1"), "/js/page.js");
assert.equal(normalizeAssetSource("<%= request.getContextPath() %>/css/site.css?v=2"), "/css/site.css");
assert.equal(normalizeAssetSource("<c:url value='/js/legacy.js'/>"), "/js/legacy.js");
assert.equal(stripLeadingContextSegment("/my-app/js/buttonbar.js"), "js/buttonbar.js");
assert.equal(stripLeadingContextSegment("/js/buttonbar.js"), undefined);
assert.equal(stripLeadingContextSegment("/webjars/jquery/jquery.js"), undefined);

assert.deepEqual(getDependencyResourcePath("static/js/view.js"), { publicPath: "js/view.js" });
assert.deepEqual(
  getDependencyResourcePath("META-INF/resources/webjars/jquery/3.7.1/jquery.js"),
  { publicPath: "webjars/jquery/3.7.1/jquery.js" }
);
assert.deepEqual(
  getDependencyResourcePath("static/js/vendor..bundle.js"),
  { publicPath: "js/vendor..bundle.js" }
);
assert.equal(getDependencyResourcePath("static/../secret.js"), undefined);
assert.equal(resourcePathMatches("webjars/JQuery/jquery.min.js", "webjars/jquery/3.7.1/jquery.min.js"), true);
assert.equal(
  getTargetSourceCandidate("/workspace/mod-a/target/classes/static/js/app.js"),
  "/workspace/mod-a/src/main/resources/static/js/app.js"
);
assert.equal(matchesExcludeGlobs("target/classes/static/app.js", ["**/target/**"]), true);
assert.equal(matchesExcludeGlobs("src/main/resources/static/app.js", ["**/target/**"]), false);
assert.equal(matchesExcludeGlobs("src/targeting/app.js", ["**/target/**"]), false);

const cssDefinitions = parseCssClassDefinitions(vscodeMock.Uri.file("/workspace/site.css"), `
/* Section header should not pollute ruleText */
.card, .toolbar-item:hover { color: red; }
@media (min-width: 800px) {
  .card.active { display: block; }
}
.hover\\:bg-red-500 { color: green; }
[data-value=".ignored"] { color: blue; }
`, "project");
assert.deepEqual(
  cssDefinitions.map((definition) => definition.name).sort(),
  ["active", "card", "card", "toolbar-item"]
);
assert.ok(!cssDefinitions.find((definition) => definition.name === "card").ruleText.includes("Section header"));

assert.deepEqual(
  extractStylesheetSources(
    '<!-- <link rel="stylesheet" href="/css/commented.css"> -->' +
    '<link rel="stylesheet" th:href="@{/css/site.css(v=${ver})}" href="../../css/site.css">' +
    '<link href="/css/print.css?v=1" rel="stylesheet">'
  ),
  ["/css/site.css", "/css/print.css?v=1"]
);

function documentWithLines(languageId, lines) {
  return {
    languageId,
    lineCount: lines.length,
    uri: vscodeMock.Uri.file("/workspace/page.js"),
    lineAt: (lineNumber) => ({ text: lines[lineNumber] }),
    getText: (range) => lines[range.start.line].slice(range.start.character, range.end.character),
    getWordRangeAtPosition(position, pattern = /-?[_a-zA-Z][\w-]*/) {
      const line = lines[position.line];
      const global = new RegExp(pattern.source, "g");
      let match;
      while ((match = global.exec(line)) !== null) {
        if (position.character >= match.index && position.character <= match.index + match[0].length) {
          return new Range(position.line, match.index, position.line, match.index + match[0].length);
        }
      }
      return undefined;
    }
  };
}

function classReference(languageId, line, value) {
  const document = documentWithLines(languageId, [line]);
  return cssClassReferenceAt(document, new Position(0, line.indexOf(value) + 1));
}

assert.equal(classReference("html", '<div class="abc other">', "abc").name, "abc");
assert.equal(classReference("html", '<div th:classappend="active">', "active").name, "active");
assert.equal(classReference("jsp", '<div class="base ${dynamic}">', "base").name, "base");
assert.equal(classReference("jsp", '<div class="base ${dynamic}">', "dynamic"), undefined);
assert.equal(classReference("jsp", '<div class=${dynamic}>', "dynamic"), undefined);
assert.equal(insideDynamicExpression("${fn({}) ? 'a' : 'b'} other", "${fn({}) ? '".length + 1), true);
assert.equal(insideDynamicExpression("${fn({}) ? 'a' : 'b'} other", "${fn({}) ? 'a' : 'b'} ".length), false);
assert.equal(classReference("javascript", 'node.classList.add("abc")', "abc").name, "abc");
assert.equal(classReference("javascript", 'node.classList.add(getPrefix(), "abc")', "abc").name, "abc");
assert.equal(classReference("javascript", '$("#x").addClass("abc active")', "abc").name, "abc");
assert.equal(classReference("javascript", 'node.className += " selected"', "selected").name, "selected");
assert.equal(classReference("javascript", 'node.setAttribute("class", "abc other")', "abc").name, "abc");
assert.equal(classReference("javascript", 'document.getElementsByClassName("abc")', "abc").name, "abc");
assert.equal(classReference("javascript", 'document.querySelector(".abc")', "abc").name, "abc");
assert.equal(classReference("javascript", 'jQuery(".abc")', "abc").name, "abc");
assert.equal(classReference("javascript", 'node.closest(".abc")', "abc").name, "abc");
assert.equal(classReference("javascript", 'const html = `<div class=\'abc\'>`', "abc").name, "abc");
assert.equal(classReference("javascript", 'const message = "abc"', "abc"), undefined);
assert.equal(classReference("javascript", '// <div class="abc">', "abc"), undefined);

const multilineClassDoc = documentWithLines("html", [
  "<div",
  '  class="panel',
  '  selected"',
  ">"
]);
assert.equal(cssClassReferenceAt(multilineClassDoc, new Position(2, 4)).name, "selected");

const multilineCallDoc = documentWithLines("javascript", [
  "node.classList.add(",
  '  "open"',
  ");"
]);
assert.equal(cssClassReferenceAt(multilineCallDoc, new Position(1, 4)).name, "open");

const noLeakClassNameDoc = documentWithLines("javascript", [
  'node.className = "card"',
  'const message = "plain"'
]);
assert.equal(cssClassReferenceAt(noLeakClassNameDoc, new Position(1, 19)), undefined);

const navDoc = documentWithLines("html", ['<button class="btn" onclick="submitForm()"></button>']);
const btnSymbol = symbolAt(navDoc, new Position(0, 16));
const fnSymbol = symbolAt(navDoc, new Position(0, 31));
const tagSymbol = symbolAt(navDoc, new Position(0, 3));
assert.equal(isLikelyFunctionCallContext(navDoc, new Position(0, 16), btnSymbol), false);
assert.equal(isLikelyFunctionCallContext(navDoc, new Position(0, 31), fnSymbol), true);
assert.equal(isLikelyFunctionCallContext(navDoc, new Position(0, 3), tagSymbol), false);

const optionalChainDoc = documentWithLines("javascript", ["MyApp?.util.getName()"]);
assert.equal(symbolAt(optionalChainDoc, new Position(0, 15)).fullName, "MyApp.util.getName");

assert.equal(
  extractLocalRepositoryFromSettings(
    "<settings><!-- <localRepository>/old/repo</localRepository> --><localRepository>/new/repo</localRepository></settings>"
  ),
  "/new/repo"
);
assert.equal(
  selectSnapshotFile(
    ["app-1.0-20260601.100000-2.jar", "app-1.0-20260601.100000-10.jar", "app-1.0-20260601.100000-10-sources.jar"],
    "app-1.0-",
    ".jar",
    "/repo"
  ),
  path.join("/repo", "app-1.0-20260601.100000-10.jar")
);
const parsedPom = parseRawPom(`
  <project>
    <groupId>com.example</groupId>
    <artifactId>parent</artifactId>
    <version>1.0</version>
    <build><plugins><plugin><dependencies>
      <dependency><groupId>org.plugin</groupId><artifactId>tool</artifactId><version>1.0</version></dependency>
    </dependencies></plugin></plugins></build>
    <profiles><profile><id>dev</id><dependencies>
      <dependency><groupId>org.profile</groupId><artifactId>dev-only</artifactId><version>1.0</version></dependency>
    </dependencies></profile></profiles>
    <dependencies>
      <dependency><groupId>com.example</groupId><artifactId>runtime-lib</artifactId><version>1.0</version></dependency>
    </dependencies>
  </project>
`);
assert.deepEqual(
  parsedPom.dependencies.map((dependency) => dependency.artifactId),
  ["runtime-lib"]
);

const dependencies = parseWebjarDependencies(`
  <project>
    <properties><jquery.version>3.7.1</jquery.version></properties>
    <dependencies>
      <dependency>
        <groupId>org.webjars</groupId>
        <artifactId>jquery</artifactId>
        <version>\${jquery.version}</version>
      </dependency>
    </dependencies>
  </project>
`);
assert.deepEqual(dependencies, [{ groupId: "org.webjars", artifactId: "jquery", version: "3.7.1" }]);

const jsconfig = `{
  // Keep project-specific compiler settings.
  "compilerOptions": {
    "target": "ES2018",
    "baseUrl": ".",
    "paths": { "@app/*": ["src/*"] },
  },
  "include": [
    "src/main/resources/static/**/*.js",
  ],
  "exclude": ["node_modules"],
}`;
const jsconfigAnalysis = analyzeJsconfig(jsconfig, [
  "src/main/resources/static/**/*.js",
  "module-a/src/main/resources/static/**/*.js"
]);
assert.equal(jsconfigAnalysis.valid, true);
assert.equal(jsconfigAnalysis.changed, true);
assert.match(jsconfigAnalysis.updatedText, /Keep project-specific compiler settings/);
const updatedJsconfig = require("jsonc-parser").parse(jsconfigAnalysis.updatedText);
assert.equal(updatedJsconfig.compilerOptions.target, "ES2018");
assert.equal(updatedJsconfig.compilerOptions.baseUrl, undefined);
assert.deepEqual(updatedJsconfig.compilerOptions.paths, { "@app/*": ["src/*"] });
assert.equal(updatedJsconfig.compilerOptions.allowJs, true);
assert.ok(updatedJsconfig.include.includes("module-a/src/main/resources/static/**/*.js"));
assert.ok(updatedJsconfig.exclude.includes("target"));
assert.equal(analyzeJsconfig("{ invalid", []).valid, false);
const customBaseUrl = analyzeJsconfig('{"compilerOptions":{"baseUrl":"src"}}', []);
assert.equal(require("jsonc-parser").parse(customBaseUrl.updatedText).compilerOptions.baseUrl, "src");

async function testMavenResolution() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "legacy-js-toolkit-"));
  const project = path.join(root, "project");
  const repository = path.join(root, "repository");
  const writeArtifact = async (artifactId, version, pom) => {
    const directory = path.join(repository, "com", "example", artifactId, version);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, `${artifactId}-${version}.pom`), pom);
    await fs.writeFile(path.join(directory, `${artifactId}-${version}.jar`), "fixture");
  };

  await fs.mkdir(project, { recursive: true });
  await fs.writeFile(path.join(project, "pom.xml"), `
    <project>
      <parent><groupId>com.example</groupId><artifactId>parent</artifactId><version>1</version><relativePath/></parent>
      <artifactId>sample</artifactId>
      <dependencies><dependency><groupId>com.example</groupId><artifactId>app</artifactId></dependency></dependencies>
    </project>
  `);
  await writeArtifact("parent", "1", `
    <project><groupId>com.example</groupId><artifactId>parent</artifactId><version>1</version>
      <dependencyManagement><dependencies>
        <dependency><groupId>com.example</groupId><artifactId>app</artifactId><version>1.0</version></dependency>
        <dependency><groupId>com.example</groupId><artifactId>frontend</artifactId><version>2.0</version></dependency>
      </dependencies></dependencyManagement>
    </project>
  `);
  await writeArtifact("app", "1.0", `
    <project>
      <parent><groupId>com.example</groupId><artifactId>parent</artifactId><version>1</version><relativePath/></parent>
      <artifactId>app</artifactId>
    </project>
  `);
  await writeArtifact("frontend", "2.0", `
    <project><groupId>com.example</groupId><artifactId>frontend</artifactId><version>2.0</version></project>
  `);

  vscodeMock.workspace.workspaceFolders = [{ uri: vscodeMock.Uri.file(project), name: "fixture" }];
  vscodeMock.workspace.getConfiguration = () => ({
    get: (name, fallback) => name === "mavenRepository" ? repository : fallback
  });
  vscodeMock.workspace.findFiles = async () => [vscodeMock.Uri.file(path.join(project, "pom.xml"))];
  const resolver = new MavenDependencyResolver({ appendLine() {} });
  const result = await resolver.resolveWorkspaceArtifacts();
  assert.deepEqual(
    result.artifacts.map(({ groupId, artifactId, version }) => `${groupId}:${artifactId}:${version}`).sort(),
    ["com.example:app:1.0", "com.example:frontend:2.0"]
  );
  await fs.rm(root, { recursive: true, force: true });
}

testMavenResolution()
  .then(() => console.log(`Indexer tests passed (${definitions.length} definitions).`))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
