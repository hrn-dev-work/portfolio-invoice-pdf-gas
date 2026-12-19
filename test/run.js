// GASのコード（src/*.gs）をそのまま読み込み、シートやDriveに触らない関数をテストする。
// 実行：npm test
// 期待値は手で計算した値をそのまま書く（本体と同じ計算で作らない）。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const ctx = { module: { exports: {} }, console, Date };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src', 'SampleData.gs'), 'utf8'), ctx);
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src', 'Logic.gs'), 'utf8'), ctx);
const f = ctx.module.exports;
const sample = require('../sample/lines.js');
// vm の中で作られた配列は別の世界の Array なので、比べるときは JSON で作り直す
const plain = (x) => JSON.parse(JSON.stringify(x));

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (e) {
    console.error('  NG  ' + name + '\n' + e.stack);
    process.exitCode = 1;
  }
}

function invoiceOf(rows) {
  return f.calcInvoice(f.parseLines(rows));
}

// ---------- 金額計算 ----------

test('10%の明細だけのとき、税抜・消費税・合計が手計算と一致する', () => {
  const rows = sample.onlyStandardRate;

  const amount = invoiceOf(rows);

  // 2×1500 + 3333 = 6333、消費税 floor(633.3) = 633
  assert.deepStrictEqual(plain(amount), {
    byRate: [{ rate: 10, subtotalYen: 6333, taxYen: 633 }],
    subtotalYen: 6333,
    taxYen: 633,
    totalYen: 6966,
  });
});

test('8%と10%が混ざるとき、税率ごとに小計と消費税を出す', () => {
  const rows = sample.mixedRates;

  const amount = invoiceOf(rows);

  // 10%：2200 → 220、8%：2940 → floor(235.2) = 235
  assert.deepStrictEqual(plain(amount.byRate), [
    { rate: 10, subtotalYen: 2200, taxYen: 220 },
    { rate: 8, subtotalYen: 2940, taxYen: 235 },
  ]);
  assert.strictEqual(amount.totalYen, 5595);
});

test('値引きの行があるとき、同じ税率の小計から差し引く', () => {
  const rows = sample.withDiscount;

  const amount = invoiceOf(rows);

  assert.strictEqual(amount.subtotalYen, 8500);
  assert.strictEqual(amount.taxYen, 850);
  assert.strictEqual(amount.totalYen, 9350);
});

test('0円の行があるとき、金額は変わらず明細には残る', () => {
  const rows = sample.withZeroYen;

  const lines = f.parseLines(rows);

  assert.strictEqual(lines.length, 2);
  assert.strictEqual(f.calcInvoice(lines).totalYen, 5500);
});

test('8%の明細が0円だけのとき、8%の欄も載せる', () => {
  const rows = [['2026/12/01', 'X01', '試供品のお茶', 1, 0, 8]];

  const amount = invoiceOf(rows);

  assert.deepStrictEqual(plain(amount.byRate), [{ rate: 8, subtotalYen: 0, taxYen: 0 }]);
});

test('1行ずつ切り捨てると1円ずれる明細のとき、税率ごとに1回だけ切り捨てる', () => {
  const rows = sample.roundingDiffers;

  const amount = invoiceOf(rows);

  // 4450 × 10% = 445（1行ずつなら 311 + 133 = 444）
  assert.strictEqual(amount.taxYen, 445);
});

test('明細が0件のとき、合計は0円で税率の欄はない', () => {
  const amount = f.calcInvoice([]);

  assert.deepStrictEqual(plain(amount), { byRate: [], subtotalYen: 0, taxYen: 0, totalYen: 0 });
});

// ---------- 明細の読み取り ----------

test('税率が10と8以外のとき、行番号つきのエラーになる', () => {
  const rows = [['2026/12/01', 'X01', '作業費', 1, 1000, 5]];

  assert.throws(() => f.parseLines(rows), /2行目：税率は10か8/);
});

test('単価が小数のとき、エラーになる', () => {
  const rows = [['2026/12/01', 'X01', '作業費', 1, 99.5, 10]];

  assert.throws(() => f.parseLines(rows), /整数/);
});

test('日付が空の行があるとき、その行は読み飛ばす', () => {
  const rows = [['', '', '', '', '', ''], ...sample.withZeroYen];

  const lines = f.parseLines(rows);

  assert.strictEqual(lines.length, 2);
});

test('別の月の明細が混ざるとき、対象月だけを取引先ごとにまとめる', () => {
  const lines = f.parseLines(ctx.SAMPLE_LINES.slice(1));

  const groups = f.groupByClient(lines, 2026, 12);

  assert.deepStrictEqual(Object.keys(groups).sort(), ['C01', 'C02', 'C03', 'C04', 'C05']);
  assert.strictEqual(groups.C01.length, 4);
  assert.strictEqual(f.formatDate(groups.C01[0].date), '2026/12/01');
});

// ---------- サンプルデータ5社の請求金額（手計算） ----------

const expectedTotals = {
  C01: { subtotalYen: 34750, taxYen: 2925, totalYen: 37675 },
  C02: { subtotalYen: 9882, taxYen: 968, totalYen: 10850 },
  C03: { subtotalYen: 13451, taxYen: 1275, totalYen: 14726 },
  C04: { subtotalYen: 10460, taxYen: 1002, totalYen: 11462 },
  C05: { subtotalYen: 24812, taxYen: 2429, totalYen: 27241 },
};
Object.keys(expectedTotals).forEach((code) => {
  test(`サンプルの${code}を計算したとき、手計算の請求金額と一致する`, () => {
    const groups = f.groupByClient(f.parseLines(ctx.SAMPLE_LINES.slice(1)), 2026, 12);

    const amount = f.calcInvoice(groups[code]);

    assert.deepStrictEqual(
      { subtotalYen: amount.subtotalYen, taxYen: amount.taxYen, totalYen: amount.totalYen },
      expectedTotals[code],
    );
  });
});

// ---------- 請求書の項目 ----------

test('12月分のとき、支払期限は翌年1月31日になる', () => {
  assert.strictEqual(f.formatDate(f.calcDueDate(2026, 12)), '2027/01/31');
});

test('1月分のとき、支払期限は2月の末日になる', () => {
  assert.strictEqual(f.formatDate(f.calcDueDate(2027, 1)), '2027/02/28');
});

test('連番が1のとき、請求番号は3桁で0を埋める', () => {
  assert.strictEqual(f.buildInvoiceNumber(2026, 12, 1), 'INV-202612-001');
});

test('取引先名にファイル名で使えない文字があるとき、_ に置き換える', () => {
  assert.strictEqual(f.buildFileName(2026, 12, 'A/B商事'), '請求書_2026-12_A_B商事.pdf');
});

test('対象月の形が違うとき、エラーになる', () => {
  assert.throws(() => f.parseMonth('2026/12'), /2026-12 の形/);
  assert.throws(() => f.parseMonth('2026-13'), /2026-12 の形/);
});

test('金額を表示するとき、3桁ごとにカンマを入れる', () => {
  assert.strictEqual(f.formatYen(1234567), '1,234,567円');
  assert.strictEqual(f.formatYen(-1000), '-1,000円');
  assert.strictEqual(f.formatYen(0), '0円');
});

test('8%の明細のとき、PDFの品名の頭に ※ が付く', () => {
  const lines = f.parseLines(sample.mixedRates);

  const rows = plain(f.buildTableRows(lines));

  assert.deepStrictEqual(rows[0], ['2026/12/01', '※ お弁当', '3', '980円', '2,940円']);
  assert.strictEqual(rows[1][1], 'コピー用紙');
});

// ---------- インボイスの記載事項 ----------

function sampleInvoice(override) {
  const lines = f.parseLines(sample.mixedRates);
  return Object.assign(
    {
      issuerName: 'サンプル商事株式会社（架空）',
      registrationNumber: 'T0000000000000',
      clientName: 'みなと食品株式会社（架空）',
      lines,
      amount: f.calcInvoice(lines),
    },
    override,
  );
}

test('記載事項がそろっているとき、足りない項目は0件になる', () => {
  assert.deepStrictEqual(plain(f.findMissingInvoiceItems(sampleInvoice({}))), []);
});

test('登録番号がT＋13桁でないとき、足りない項目として挙がる', () => {
  const invoice = sampleInvoice({ registrationNumber: 'T123' });

  assert.deepStrictEqual(plain(f.findMissingInvoiceItems(invoice)), ['登録番号（T＋13桁）']);
});

test('宛名がないとき、足りない項目として挙がる', () => {
  const invoice = sampleInvoice({ clientName: '' });

  assert.deepStrictEqual(plain(f.findMissingInvoiceItems(invoice)), ['宛名']);
});

test('設定の登録番号が空のとき、エラーになる', () => {
  const rows = ctx.SAMPLE_SETTINGS.map((r) => (r[0] === '登録番号' ? ['登録番号', ''] : r));

  assert.throws(() => f.parseSettings(rows), /登録番号/);
});

// ---------- 二重発行の確認 ----------

test('同じ月・同じ取引先の発行記録があるとき、作成済みと判定する', () => {
  const log = [
    [
      '2026/12/31 10:00',
      '2026-12',
      'C01',
      'INV-202612-001',
      37675,
      'https://example.com',
      '作成済み',
    ],
  ];

  assert.strictEqual(f.isAlreadyIssued(log, '2026-12', 'C01'), true);
});

test('別の月の発行記録しかないとき、作成済みと判定しない', () => {
  const log = [
    [
      '2026/11/30 10:00',
      '2026-11',
      'C01',
      'INV-202611-001',
      1000,
      'https://example.com',
      '作成済み',
    ],
  ];

  assert.strictEqual(f.isAlreadyIssued(log, '2026-12', 'C01'), false);
});

// ---------- メール ----------

test('メールの下書きを作るとき、件名と本文に請求金額と期限が入る', () => {
  const settings = f.parseSettings(ctx.SAMPLE_SETTINGS);
  const lines = f.parseLines(sample.withDiscount);
  const invoice = {
    year: 2026,
    month: 12,
    number: 'INV-202612-001',
    clientName: 'みなと食品株式会社（架空）',
    contactName: '山田',
    honorific: '様',
    amount: f.calcInvoice(lines),
    dueDate: f.calcDueDate(2026, 12),
  };

  const mail = f.buildMail(invoice, settings);

  assert.strictEqual(mail.subject, '【請求書】2026年12月分（サンプル商事株式会社（架空））');
  assert.ok(mail.body.includes('ご請求金額：9,350円（税込）'));
  assert.ok(mail.body.includes('お支払期限：2027/01/31'));
});

console.log(`\n${passed}件のテストが通りました。`);
