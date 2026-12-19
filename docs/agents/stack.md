# Stack

| Layer | Choice |
|-------|--------|
| Runtime | Google Apps Script (V8), container-bound to a spreadsheet |
| Services | SpreadsheetApp, DocumentApp, DriveApp, GmailApp (drafts only), PropertiesService (`TEMPLATE_DOC_ID`) |
| Deploy | clasp, `rootDir: src` (`.clasp.json` local only) |
| Tests | Node.js, `test/run.js` loads `src/SampleData.gs` and `src/Logic.gs` with `vm`; fixtures in `sample/` |
| CI | GitHub Actions: `test.yml` (npm ci, lint, format:check, test), `secret-audit.yml` |

## Formatting and lint

Prettier (`.prettierrc.json`) and ESLint `@eslint/js` recommended (`eslint.config.js`). Test names follow "〜のとき、〜になる", one behavior per test, expected values hard-coded.

## Commands

```bash
npm test
npm run lint
npm run format:check
```
