# Sample app: create per-client invoice PDFs and email drafts from a list of line items

[![日本語](https://img.shields.io/badge/%E6%97%A5%E6%9C%AC%E8%AA%9E-57606a?style=for-the-badge)](./README.md) [![English](https://img.shields.io/badge/English-0969da?style=for-the-badge)](./README.en.md)

## What it is

From a "line items" sheet in Google Sheets, one menu click creates an **invoice PDF for each client**, saves it to Google Drive, and creates a **Gmail draft with the PDF attached**.
It is a sample for the problem "we make month-end invoices one client at a time by hand". On 5 fictional clients and 20 line items, **PDFs and drafts for all 5 clients took 31.1 seconds** (measured in Google Sheets).

| Line items sheet | Finished invoice PDF |
|---|---|
| ![Line items sheet](docs/screenshots/1-lines.png) | ![Invoice PDF](docs/screenshots/2-invoice-pdf.png) |

Issue log (PDFs and Gmail drafts created for all 5 clients):

![Issue log](docs/screenshots/3-issue-log.png)

## Who it is for

- Companies that make invoices one by one in Excel or Word, export to PDF, and attach them to email
- Companies whose clients and line items are already in a spreadsheet

## What you can do

1. Menu "請求書" (Invoices) → "請求書を作る" (create invoices), then enter the month (e.g. 2026-12)
2. The month's line items are grouped by client, and totals and consumption tax are calculated per tax rate
3. A Google Docs template is filled in, turned into a PDF, and saved in Drive at `請求書/2026-12/` as `請求書_2026-12_<client>.pdf`
4. A Gmail **draft** with the PDF attached is created
5. The "発行ログ" (issue log) sheet records the time, invoice number, amount, PDF link, and status

## What it deliberately does not do

- **It does not send email.** It only creates drafts. A person sends them after checking.
- No payment matching and no export to accounting software.
- No decisions on tax or Japan's Electronic Books Maintenance Act. For real use, the client's tax accountant confirms these.
- **All data is fictional.** Company names, the registration number (`T0000000000000`), addresses, and bank accounts do not exist.

## How it works

```mermaid
flowchart LR
    S[Line items sheet] --> G[Apps Script]
    C[Clients sheet] --> G
    K[Settings sheet] --> G
    G -->|per tax rate| A[Invoice amount]
    T[Docs template] -->|copy and fill| D[Invoice]
    A --> D
    D -->|to PDF| P[Drive 請求書/2026-12/]
    P -->|attach| M[Gmail draft]
    G -->|record| L[Issue log]
```

## How rounding works

Consumption tax is calculated by **totaling the pre-tax amount per tax rate and rounding down once per rate**. Rounding each line and adding them up is not allowed under Japan's qualified invoice system.

Example: two 10% lines of 3,115 yen and 1,335 yen

| Method | Tax |
|---|---|
| Round down each line, then add (311 + 133) | 444 yen |
| Round down once from the 4,450 yen total (this app) | **445 yen** |

The business may choose to round down, round up, or round half up. This sample rounds down. To change it, edit one place: `calcInvoice` in `src/Logic.gs`.

## Qualified invoice requirements

| Requirement | How this app handles it |
|---|---|
| Issuer name and registration number | From the settings sheet. No invoice is made unless the number is "T + 13 digits" |
| Transaction date | A date on every line |
| Description (and that an item is reduced-rate) | Item name. 8% items get a "※" mark, explained below the table |
| Totals per tax rate, with the rate | "10%対象 ◯円" and "8%対象 ◯円" |
| Consumption tax per tax rate | Rounded down once per rate |
| Recipient name | Client name and honorific from the clients sheet |

If a client is missing any item, no PDF is made and the issue log records "要確認" (needs checking).

## Safety measures

| Measure | Reason |
|---|---|
| Email is only created as a draft | Wrong amounts or recipients never reach a client directly |
| Re-creating the same month for the same client asks once, for all such clients | Prevents double billing |
| A failure for one client does not stop the run; only that client is marked "needs checking" | You never end up unsure which clients were done |
| Amounts are calculated in whole yen only | Decimals cause rounding errors |
| Lines with a decimal unit price or a rate other than 10% or 8% stop with the row number | Input mistakes are easy to find |
| The working copy of the document is trashed after the PDF is made | No half-finished files stay in Drive |
| Only the permissions needed (this spreadsheet, Docs, Drive, Gmail drafts) | Set in `src/appsscript.json` |

## Tests

[![test](https://github.com/hrn-dev-work/portfolio-invoice-pdf-gas/actions/workflows/test.yml/badge.svg)](https://github.com/hrn-dev-work/portfolio-invoice-pdf-gas/actions/workflows/test.yml) [![secret-audit](https://github.com/hrn-dev-work/portfolio-invoice-pdf-gas/actions/workflows/secret-audit.yml/badge.svg)](https://github.com/hrn-dev-work/portfolio-invoice-pdf-gas/actions/workflows/secret-audit.yml)

```bash
npm test
```

30 tests in Node.js cover the calculations and checks that do not touch sheets or Drive (`src/Logic.gs`). Expected values are written as hand-calculated numbers.

- Amounts: 10% only, mixed 8% and 10%, discounts, zero-yen lines, lines that differ by 1 yen if rounded one by one, no lines
- Invoice totals for the 5 sample clients (e.g. Minato Foods 37,675 yen, Hidamari Shop 14,726 yen)
- Input mistakes (tax rate, decimal unit price) and line items from other months
- Due date (December → January 31 of the next year, January → end of February), invoice number, file name
- Qualified invoice requirement check, double-issue check, email text

## Getting started

1. Create a new Google Spreadsheet, and set the time zone to "(GMT+09:00) Tokyo" under "File" → "Settings"
2. Open "Extensions" → "Apps Script", paste `src/Logic.gs`, `src/Main.gs`, and `src/SampleData.gs` as files with the same names, and save
3. Reload the spreadsheet. A "請求書" (Invoices) menu appears
4. "請求書" → "① サンプルデータを入れる" (load sample data). The first run asks for permission
5. "請求書" → "② 請求書のひな形を作る" (create the invoice template). A template document appears in Drive (edit the design there)
6. "請求書" → "請求書を作る" (create invoices) → enter `2026-12`
7. Five PDFs appear in Drive at `請求書/2026-12/`, five Gmail drafts are created, and the issue log is updated

Running "請求書を作る" again asks about clients that are already done.

**Developing with clasp**
```bash
npm install -g @google/clasp
clasp login
cp .clasp.json.example .clasp.json   # replace scriptId
clasp push
```

## Limits and notes (as of December 2026)

- When sending the drafts, stay within Gmail's daily sending limit.
- Apps Script stops after 6 minutes per run. With many clients, split the run.
- Check the latest limits on the [official Apps Script quotas page](https://developers.google.com/apps-script/guides/services/quotas).

## Technologies used

Google Apps Script (SpreadsheetApp, DocumentApp, DriveApp, GmailApp, PropertiesService) / clasp / Node.js (tests) / Prettier and ESLint / GitHub Actions

## Main files

| File | Role |
|---|---|
| `src/Logic.gs` | Amount calculation, requirement check, text building (the tested part) |
| `src/Main.gs` | Connects to Sheets, Docs, Drive, and Gmail |
| `src/SampleData.gs` | Fictional sample data |
| `test/run.js`, `sample/lines.js` | Tests and test line items |

Notes for agents (AI) are in English only (`CONTEXT.md`, `docs/agents/`).

---

Author: HRN (portfolio sample)
