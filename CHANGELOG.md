# Changelog

## 0.0.9

- Invoke the TypeScript 7 compiler directly for `compile` and `watch` scripts instead of being shadowed by `typescript-compiler-api`.
- Trim unused files under `node_modules/typescript-compiler-api` and exclude `AGENTS.md`, `artifacts/`, and `scripts/` in `.vscodeignore` to significantly reduce VSIX size.
- Output packaged VSIX artifacts to `artifacts/` via `scripts/package-vsix.mjs` and ignore `artifacts/` in `.gitignore`.
- Run `npm test` in GitHub Actions CI.
- Deduplicate `target/classes` frontend outputs against existing workspace source files under `src/main/resources`.
- Respect `excludeGlobs` during incremental file watcher updates, remove stale index entries on read/parse failures, keep project/dependency file counts accurate, guard against overlapping rebuilds, and add 500 ms debounce for CSS updates.
- Add O(1) qualified-name lookup and index class field arrow/function properties in `JavaScriptIndexer`.
- Avoid triggering JavaScript function navigation or hover on HTML comments, tag names, class attributes, and single-line JS comments.
- Support JSP context-path expressions, `<c:url>`, parameterized static Thymeleaf URLs, context-path prefix fallback, HTML comment stripping, `excludeGlobs`, 2 MB document size guards, and per-scan `findFiles` caching in script and stylesheet scanners.
- Expand CSS class recognition to support multi-line attributes and DOM calls, balanced parentheses, `th:class`/`th:classappend`, jQuery `.addClass`/`.removeClass`/`.toggleClass`/`.hasClass`/`jQuery(...)`, `className =`/`+=`, and accurate nested dynamic expression checks.
- Fix CSS `ruleText` capturing leading comments and avoid partial matching of escaped CSS selectors.
- Improve Maven and WebJar scanning: strip comments in `~/.m2/settings.xml`, exclude `<build>`/`<profiles>`/`<reporting>` when reading project dependencies, unify resource artifact matching, fix numeric SNAPSHOT ordering, reuse fresh cached JAR extractions, avoid losing all dependency JS when one static script path is unresolved, and support case-insensitive WebJar matching plus safe `..` segment checks.
- Extend inline HTML highlighting for semantic variable reassignments, `+=` concatenations, and `innerHTML +=` / `outerHTML +=`.
- Display CSS index timestamps/state and `tsconfig.json` status in `Show JavaScript and CSS Index Status`, detect `build.gradle.kts`, and align the `enableInlineHtmlHighlight` setting description with actual VS Code behavior.

## 0.0.8

- Move the AST parser dependency to `typescript-compiler-api` (TypeScript 6) and add TypeScript 7 as a devDependency.

## 0.0.7

- Add CSS class Go to Definition, Peek Definition, and Hover support for HTML and JSP.
- Recognize class names in inline HTML and common JavaScript or TypeScript DOM APIs.
- Index project stylesheets, linked stylesheets, `target/classes` CSS, and referenced Maven dependency CSS.
- Return multiple locations for duplicate CSS class definitions.
- Add incremental CSS file updates, CSS index status, settings, tests, and documentation.

## 0.0.6

- Stop generating the TypeScript 6 deprecated `baseUrl` compiler option.
- Remove legacy generated `"baseUrl": "."` during safe `jsconfig.json` updates.
- Preserve custom non-dot `baseUrl` values to avoid changing module resolution behavior.
- Index frontend artifacts inherited from Maven parent `dependencyManagement` when resolving referenced JavaScript resources.
- Restore navigation for shared functions and returned object methods from dependency JARs.

## 0.0.5

- Fix the Traditional Chinese and English README language switch links.

## 0.0.4

- Add two animated feature demos to the Traditional Chinese and English README files.
- Add repository metadata so Marketplace README images resolve correctly.

## 0.0.3

- Add automatic checks for safe jsconfig.json updates in Java Web workspaces.
- Add Check jsconfig.json and Update jsconfig.json Safely commands.
- Add a diff preview before applying jsconfig.json changes.
- Preserve existing compiler options, paths, comments, trailing commas, and custom settings.
- Only append missing include/exclude entries and missing recommended compiler options.
- Re-read jsconfig.json before writing to avoid overwriting edits made during preview.
- Refuse to update invalid JSONC or unsupported field types.
- Add a separate prompt setting and reset state for jsconfig.json updates.

## 0.0.2

- Change the Marketplace publisher to BucketHsu.
- Resolve Maven parent POMs, dependency management, imported BOMs, and relevant transitive dependencies.
- Index JavaScript from Spring Boot dependency JAR resource roots: static, public, resources, and META-INF/resources.
- Support functions from shared frontend dependency JARs without a machine-specific source path.
- Detect the Maven local repository from extension settings, Maven configuration, environment variables, settings.xml, or the current user home directory.
- Prefer static Thymeleaf th:src references over browser fallback src paths.
- Limit Maven dependency traversal and prioritize referenced JavaScript resources to reduce indexing time and memory usage.

## 0.0.1

- Add JavaScript / TypeScript inline HTML syntax highlighting.
- Support automatic detection for html/template/markup/view variables.
- Support innerHTML and outerHTML assignments.
- Support insertAdjacentHTML second argument.
- Support optional /*html*/ marker.
- Add legacy JavaScript function indexing.
- Add Go to Definition support for common JavaScript function patterns.
- Add Hover support with JSDoc extraction.
- Add best-effort WebJar JavaScript indexing.
- Add JSP / HTML script src scanning.
- Add jsconfig.json creation prompt for Java Web projects.
- Add Traditional Chinese and English documentation.
- Add VSIX packaging ignore rules and GitHub CI.
