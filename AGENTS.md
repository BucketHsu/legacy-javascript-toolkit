# AGENTS.md

本文件提供給在此儲存庫協助開發、除錯與維護的 AI coding agent 與協作者參考。內容皆以目前程式碼與設定為準，修改前請先確認相關檔案現況。

## 專案概述

- **名稱**：`legacy-javascript-toolkit`（Display Name：`Legacy JavaScript Toolkit`）
- **類型**：VS Code 擴充套件（publisher：`BucketHsu`、授權：MIT、VS Code：`^1.90.0`、建議環境：Node.js 20+）
- **目前版本**：`package.json` 為 `0.0.9`
- **定位**：補強 Java / Spring Boot / 傳統 Java Web 專案（`src/main/resources/static`、`public`、`META-INF/resources`、`src/main/webapp`、`WebRoot`、`WebContent`、JSP/JSPX/Tag File、Maven 多模組與 WebJar）的原生 JavaScript 開發體驗。
- **核心能力**：
  1. Inline HTML 語法高亮（TextMate grammar injection，支援 `/*html*/` 明確標記）。
  2. JavaScript / TypeScript function Go to Definition 與 JSDoc Hover。
  3. HTML / JSP / JS / TS 的 CSS class Go to Definition 與 Hover。
  4. 本機 Maven dependency / WebJar / `target/classes` 前端資產索引。
  5. `jsconfig.json` 建立與 JSONC 安全更新輔助。

## 常用指令

```bash
npm ci               # 依 package-lock.json 安裝依賴
npm run compile      # tsc -p ./，編譯 src/ 至 out/
npm run watch        # 監聽模式編譯
npm test             # 先執行 npm run compile，再執行 node test/indexer.test.js
npm run package      # 執行 scripts/package-vsix.mjs，打包 VSIX 至 artifacts/（vscode:prepublish 會先編譯）
```

- 在 VS Code 開啟專案資料夾後，按 `F5` 可啟動 Extension Development Host。
- `out/`、`artifacts/` 與 `*.vsix` 已列於 `.gitignore`，請勿提交產物。
- `.github/workflows/ci.yml` 在 Node.js 20 環境執行 `npm ci`、`npm test` 與 `npm run package`。

## 專案結構與模組職責

| 路徑 | 職責 |
| --- | --- |
| `package.json` | 擴充套件 manifest、activationEvents、6 個指令、10 項設定、grammar contribution 與依賴 |
| `tsconfig.json` | TypeScript 設定（`ES2022`、`commonjs`、`strict: true`、`rootDir: src`、`outDir: out`） |
| `src/extension.ts` | 擴充套件進入點；註冊 Provider（`javascript`/`javascriptreact`/`typescript`/`typescriptreact`/`html`/`jsp`）、指令、設定變更監聽、延遲啟動（800 ms 偵測 `jsconfig.json`、1500 ms 建索引）與 Output Channel `Legacy JavaScript Toolkit` |
| `src/utils.ts` | 共用純函式與常數（`DEFAULT_EXCLUDE_GLOBS`、`decodeUtf8`、`matchesExcludeGlobs`、`resourcePathMatches`、`stripLeadingContextSegment`、`getTargetSourceCandidate`、`normalizeAssetSource`、`extractStaticThymeleafUrl`、`isClassAttributeAt`、`insideDynamicExpression`、`stripHtmlComments`、`runInBatches`、`messageOf`） |
| `src/javascriptIndexer.ts` | 透過 `typescript-compiler-api` AST 解析 JS/JSX/TS/TSX function（宣告、函式運算式、箭頭函式、物件方法、命名空間賦值、class 方法／field arrow 與 JSDoc）；單檔上限 2 MB、500 ms debounce 增量更新並套用 `excludeGlobs` |
| `src/navigationProvider.ts` | Function Definition Provider、`symbolAt`（處理 `?.` 與 qualified name）與 `isLikelyFunctionCallContext`（避開 HTML 註解、標籤名、class 屬性與單行 JS 註解） |
| `src/hoverProvider.ts` | Function Hover Provider（最多顯示 8 筆候選、JSDoc 摘要、`@param`/`@returns`、來源與 `sourceType`；`markdown.isTrusted = false`） |
| `src/cssClassIndexer.ts` | 自訂輕量 CSS parser（處理註解、字串、at-rule、巢狀規則，忽略規則前導註解與 escaped dot）；單檔上限 2 MB、500 ms debounce 增量更新並套用 `excludeGlobs` |
| `src/cssClassProvider.ts` | CSS class Definition 與 Hover Provider；支援跨行屬性／呼叫、`class`/`className`/`th:class`/`th:classappend`（排除巢狀動態片段）與 DOM／jQuery API（最多顯示 6 筆 Hover、規則截斷 2500 字元；`markdown.isTrusted = false`） |
| `src/scriptReferenceScanner.ts` | 掃描 `*.{html,htm,jsp,jspx,tag,tagx}`（每 workspace 上限 2000 檔、單檔上限 2 MB、剝離 HTML 註解與快取 `findFiles`）的 `<script src>`、`<c:url>`、JSP contextPath 與靜態 `th:src="@{...}"`（靜態 `th:src` 優先） |
| `src/stylesheetReferenceScanner.ts` | 掃描上述文件的 `<link rel="stylesheet" href>` 或 `.css` `href`／`<c:url>`／JSP contextPath／靜態 `th:href="@{...}"` |
| `src/mavenDependencyResolver.ts` | 純本機解析 `pom.xml`（上限 300 檔）、parent POM、`dependencyManagement`、imported BOM、transitive dependency（上限 600 個 artifact）與 `managedResourceCandidates`，排除 `<build>`/`<profiles>`/`<reporting>` 並剝離 `settings.xml` 註解，不呼叫 Maven 或下載套件 |
| `src/webjarScanner.ts` | 掃描 `target/classes`（與既有 `src/main/resources` 去重）及 Maven dependency JAR（JAR 上限 100 MB、單檔上限 2 MB），依 `size`/`mtimeMs` 重用快取於 `context.globalStorageUri/maven-resources`；快取 `artifactResolution` 直到 `resetCache()` |
| `src/projectDetector.ts` | 偵測 `pom.xml`/`build.gradle`/`build.gradle.kts` 與 Java Web 目錄（遞迴 `depth < 5`），產生 `jsconfig.json` 的 `include` 清單 |
| `src/jsconfigManager.ts` | 互動式建立、檢查、安全更新與重設提醒狀態（`workspaceState` keys：`legacyJavascriptToolkit.skipJsconfigPrompt`、`legacyJavascriptToolkit.skipJsconfigUpdatePrompt`）；寫入前重新讀取分析避免覆蓋預覽期間的修改 |
| `src/jsconfigUpdater.ts` | 使用 `jsonc-parser` 保留註解、尾端逗號與既有設定；只補入缺少的 `include`/`exclude` 與不存在的 `compilerOptions`，並僅移除舊版產生的 `"baseUrl": "."` |
| `syntaxes/javascript-inline-html.injection.json` | TextMate grammar injection（`inline.legacy-javascript-html`），注入 `source.js`/`source.jsx`/`source.ts`/`source.tsx`；支援變數名含 `html`/`template`/`markup`/`view`、`innerHTML`/`outerHTML`、`insertAdjacentHTML` 第二參數與 `/*html*/` marker |
| `test/indexer.test.js` | 以 `node:assert/strict` 與 `Module._load` mock `vscode`，直接載入 `out/*.js` 驗證索引、CSS class、script/stylesheet 掃描、`jsconfig` 更新與 Maven 解析 |
| `scripts/package-vsix.mjs` | 透過 `@vscode/vsce` 的 `createVSIX` 將打包成品輸出至 `artifacts/<name>-<version>.vsix` |
| `.vscodeignore` | VSIX 打包排除規則 |
| `README.md` / `README.en.md` / `CHANGELOG.md` | 中英文說明文件與變更紀錄 |

## Maven Local Repository 偵測順序

`src/mavenDependencyResolver.ts` 依下列順序決定本機 Maven repository 路徑：

1. 設定 `legacyJavaScriptToolkit.mavenRepository`
2. workspace 內 `.mvn/maven.config` 的 `-Dmaven.repo.local`
3. 環境變數 `MAVEN_REPO_LOCAL` 或 `M2_REPO`
4. `~/.m2/settings.xml` 的 `<localRepository>`
5. `~/.m2/repository`

## 開發與修改慣例

- **Compiler API 匯入來源**：`src/javascriptIndexer.ts` 必須維持 `import * as ts from "typescript-compiler-api"`，不要改回 `"typescript"`。
- **可測試的純函式邊界**：將核心解析與比對邏輯維持為匯出的純函式（例如 `parseFunctionDefinitions`、`parseCssClassDefinitions`、`cssClassReferenceAt`、`analyzeJsconfig`、`extractScriptSources`、`extractStylesheetSources`、`getDependencyResourcePath`、`parseWebjarDependencies`、`parseRawPom`），以利 `test/indexer.test.js` 在無 VS Code 執行環境下驗證。
- **檔案編碼與錯誤處理**：讀取原始碼、HTML/JSP 與 `jsconfig.json` 一律使用 `new TextDecoder("utf-8", { fatal: true })` 並檢查 NUL 字元；非 UTF-8 或超過上限的檔案應寫入 Output channel 警告後略過，不要讓單一檔案中斷整體索引。
- **安全性**：Hover `MarkdownString` 維持 `isTrusted = false`，並對動態內容與 inline code 做跳脫。
- **`jsconfig.json` 安全更新原則**：
  - 不可覆蓋既有 `jsconfig.json` 或改寫使用者既有 `compilerOptions`（如 `target`、`paths`）。
  - 保留 JSONC 註解與尾端逗號。
  - 只移除 `"baseUrl": "."`；其他自訂 `baseUrl` 值必須保留。
  - 格式或欄位型別錯誤時禁止寫入，僅提示並開啟檔案。
  - 套用更新前重新讀取檔案分析。
- **CSS class 誤判控管**：只從 HTML/JSP `class`/`className` 屬性與明確的 DOM / selector API（`classList.*`、`getElementsByClassName`、`setAttribute("class", ...)`、`querySelector`/`querySelectorAll`/`matches`/`closest`/`$`）辨識 class；排除 `${...}` 與 `<%...%>` 動態片段，不可將一般字串視為 class。
- **Inline HTML 標記**：複雜 template literal 以 `/*html*/` 作為最穩定的明確標記方式。
- **語言與格式**：UI 訊息、Output channel 紀錄、中文文件與註解一律使用繁體中文（台灣），避免簡體中文與中國用語；程式碼與文件換行維持 `LF`；不使用 emoji。
- **公開儲存庫衛生**：本專案以 MIT 授權公開發布，程式、註解、文件、測試範例與 commit message 不可包含私人套件名稱、公司內部路徑、帳號或個人資訊。
- **最小修改與範圍控制**：依需求做最小且符合既有架構的調整；除非任務要求，否則不要順手修改未相關的文件、依賴或設定。

## 已知陷阱與現況注意事項

- **`tsc` binary 遮蔽**：`package.json` 同時宣告 `"typescript-compiler-api": "npm:typescript@^6.0.0"`（`dependencies`，實際安裝 `6.0.3`）與 `"typescript": "^7.0.2"`（`devDependencies`），因此 `node_modules/.bin/tsc` 仍指向 `typescript-compiler-api`。`npm run compile` 與 `npm run watch` 已改為直接呼叫 `node ./node_modules/typescript/bin/tsc`，避免被遮蔽；調整依賴時請維持此呼叫方式。
- **TextMate grammar 限制**：`legacyJavaScriptToolkit.enableInlineHtmlHighlight` 目前無法在 runtime 動態卸載已由 VS Code 靜態載入的 grammar contribution；要完全停用 inline HTML 高亮需停用擴充套件本身。
- **`parseWebjarDependencies` 狀態**：`src/webjarScanner.ts` 仍匯出 `parseWebjarDependencies` 並由 `test/indexer.test.js` 測試，但實際執行時的 Maven dependency 解析已由 `MavenDependencyResolver` 負責。
- **跨 workspace 快取目錄**：`WebjarScanner` 解壓的快取位於共用 `context.globalStorageUri/maven-resources`，為避免多視窗互刪快取，目前僅透過 `size`/`mtimeMs` 重用避免重複寫入，不會自動刪除舊版本資料夾。
- **JSP language id 依賴外部套件**：`jsp` selector 需視使用者是否安裝提供 `jsp` language id 的擴充套件。
- **Git 變更檢查**：在 WSL / `/mnt/d` 環境若出現大量檔案 modified，先確認是否僅為 CRLF/LF 換行差異再判斷實質修改。

## 修改後驗證清單

1. 修改 `src/` 或 `test/` 後執行 `npm test`，確認編譯與單元測試皆通過。
2. 修改 `package.json`、`.vscodeignore`、`dependencies` 或準備發布時，執行 `npm run package` 檢查打包是否成功。
3. 修改 Provider、指令、設定或 `syntaxes/javascript-inline-html.injection.json` 時，於 VS Code Extension Development Host（`F5`）手動驗證實際行為。
4. 若新增或修改設定／指令／功能說明，確認是否需要同步更新 `README.md`、`README.en.md` 與 `CHANGELOG.md`。
