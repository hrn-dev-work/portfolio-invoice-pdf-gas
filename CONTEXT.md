# portfolio-invoice-pdf-gas

Portfolio sample: Google Apps Script that turns a month's line items into one invoice PDF per client, saves it to Drive, and creates a Gmail draft. Never sends.

Detailed human docs live in `README.md` (ja) and `README.en.md` (en). This file is the domain glossary and implementation traps for agents. Read it plus `docs/agents/` before non-trivial work.

---

## Domain Language

**Line item (明細)**:
One row: date, client code, item, quantity, unit price (whole yen, negative for discounts), tax rate (10 or 8).

**Invoice (請求書)**:
All line items of one client for one month. Number `INV-yyyymm-NNN`. Due date is the end of the next month.

**Issue log (発行ログ)**:
One row per attempt: time, month, client code, number, total, PDF URL, status (`下書き作成済み` or `要確認：...`).

## System Architecture & Constraints

See [docs/agents/stack.md](docs/agents/stack.md).

## Implementation traps

- Tax is computed once per rate on the rate subtotal, rounded down (`Math.floor(subtotal * rate / 100)`). Never round per line.
- All money is integer yen. No floats.
- Keep pure logic in `src/Logic.gs` (tested in Node); `src/Main.gs` only reads, calls, writes.
- Email is a Gmail draft only. Never add sending.
- Same month + same client already in the issue log: ask once before re-creating.
- One client failing must not stop the run; log it as `要確認`.
- Do not state tax-law conclusions in docs; defer to the client's tax accountant.
- All data is fictional. Registration number stays `T0000000000000`. Use `@example.com` / `@example.jp`.
