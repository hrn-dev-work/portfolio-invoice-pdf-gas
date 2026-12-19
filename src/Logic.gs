/**
 * 請求書の計算・判定・文面づくり（シートやDriveに触らない部分）。
 * Node.js でテストする（test/run.js）。データはすべて架空。
 */

var TAX_RATES = [10, 8];
var REDUCED_RATE = 8;

/** 'yyyy-mm' を年と月に分ける */
function parseMonth(text) {
  var m = String(text)
    .trim()
    .match(/^(\d{4})-(\d{1,2})$/);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) {
    throw new Error('対象月は 2026-12 の形で入力してください: ' + text);
  }
  return { year: Number(m[1]), month: Number(m[2]) };
}

function formatMonth(year, month) {
  return year + '-' + ('0' + month).slice(-2);
}

/** セルの値（Date か 'yyyy/mm/dd'）を Date にする */
function toDate(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') return value;
  var m = String(value).match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (!m) throw new Error('日付として読めません: ' + value);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function formatDate(date) {
  return (
    date.getFullYear() +
    '/' +
    ('0' + (date.getMonth() + 1)).slice(-2) +
    '/' +
    ('0' + date.getDate()).slice(-2)
  );
}

function formatYen(amount) {
  var sign = amount < 0 ? '-' : '';
  return sign + String(Math.abs(amount)).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '円';
}

/**
 * 明細シートの行を読む。1行目は見出し。
 * 列：日付, 取引先コード, 品名, 数量, 単価（円）, 税率（%）
 */
function parseLines(rows) {
  return rows
    .filter(function (row) {
      return row[0] !== '' && row[0] !== null;
    })
    .map(function (row, i) {
      var quantity = Number(row[3]);
      var unitPriceYen = Number(row[4]);
      var taxRate = Number(row[5]);
      if (!Number.isInteger(quantity) || !Number.isInteger(unitPriceYen)) {
        throw new Error('明細 ' + (i + 2) + '行目：数量と単価は整数で入力してください');
      }
      if (TAX_RATES.indexOf(taxRate) < 0) {
        throw new Error('明細 ' + (i + 2) + '行目：税率は10か8にしてください（' + row[5] + '）');
      }
      return {
        date: toDate(row[0]),
        clientCode: String(row[1]),
        item: String(row[2]),
        quantity: quantity,
        unitPriceYen: unitPriceYen,
        amountYen: quantity * unitPriceYen,
        taxRate: taxRate,
      };
    });
}

/** 対象月の明細を、取引先コードごとにまとめる（明細の順番は日付順） */
function groupByClient(lines, year, month) {
  var groups = {};
  lines
    .filter(function (line) {
      return line.date.getFullYear() === year && line.date.getMonth() + 1 === month;
    })
    .sort(function (a, b) {
      return a.date - b.date;
    })
    .forEach(function (line) {
      (groups[line.clientCode] = groups[line.clientCode] || []).push(line);
    });
  return groups;
}

/**
 * 請求金額を計算する。
 * 税率ごとに税抜の小計を出し、税率ごとに消費税を1回だけ計算して切り捨てる。
 * （明細1行ごとに端数を処理して足し上げる方法は、インボイス制度では認められていない）
 */
function calcInvoice(lines) {
  var byRate = TAX_RATES.map(function (rate) {
    var subtotalYen = lines
      .filter(function (line) {
        return line.taxRate === rate;
      })
      .reduce(function (sum, line) {
        return sum + line.amountYen;
      }, 0);
    // 整数どうしで計算してから切り捨てる（小数を経由しないので誤差が出ない）
    var taxYen = Math.floor((subtotalYen * rate) / 100);
    return { rate: rate, subtotalYen: subtotalYen, taxYen: taxYen };
  }).filter(function (r) {
    // その税率の明細が1行でもあれば載せる（0円の明細だけでも載せる）
    return lines.some(function (line) {
      return line.taxRate === r.rate;
    });
  });
  var subtotalYen = byRate.reduce(function (s, r) {
    return s + r.subtotalYen;
  }, 0);
  var taxYen = byRate.reduce(function (s, r) {
    return s + r.taxYen;
  }, 0);
  return {
    byRate: byRate,
    subtotalYen: subtotalYen,
    taxYen: taxYen,
    totalYen: subtotalYen + taxYen,
  };
}

/** 請求番号：INV-202612-001 */
function buildInvoiceNumber(year, month, sequence) {
  return 'INV-' + year + ('0' + month).slice(-2) + '-' + ('00' + sequence).slice(-3);
}

/** 支払期限：翌月末 */
function calcDueDate(year, month) {
  return new Date(year, month + 1, 0);
}

/** ファイル名に使えない文字を置き換える */
function buildFileName(year, month, clientName) {
  var safe = String(clientName).replace(/[\\/:*?"<>|]/g, '_');
  return '請求書_' + formatMonth(year, month) + '_' + safe + '.pdf';
}

function isValidRegistrationNumber(text) {
  return /^T\d{13}$/.test(String(text));
}

/**
 * 適格請求書（インボイス）の記載事項がそろっているかを確かめる。
 * 足りない項目の名前の一覧を返す（空ならそろっている）。
 */
function findMissingInvoiceItems(invoice) {
  var missing = [];
  if (!invoice.issuerName) missing.push('発行者の名前');
  if (!isValidRegistrationNumber(invoice.registrationNumber)) missing.push('登録番号（T＋13桁）');
  if (!invoice.lines.length) missing.push('取引の内容');
  if (
    invoice.lines.some(function (line) {
      return !line.date;
    })
  )
    missing.push('取引年月日');
  if (
    invoice.lines.some(function (line) {
      return !line.item;
    })
  )
    missing.push('品名');
  if (!invoice.amount.byRate.length) missing.push('税率ごとの合計と税率');
  if (
    invoice.amount.byRate.some(function (r) {
      return typeof r.taxYen !== 'number';
    })
  ) {
    missing.push('税率ごとの消費税額');
  }
  if (!invoice.clientName) missing.push('宛名');
  return missing;
}

/** 発行ログ（見出しを除く）に、同じ月・同じ取引先の記録があるか */
function isAlreadyIssued(logRows, monthText, clientCode) {
  return logRows.some(function (row) {
    return String(row[1]) === monthText && String(row[2]) === clientCode;
  });
}

/** PDFの明細表の行（品名の頭の ※ は軽減税率の印） */
function buildTableRows(lines) {
  return lines.map(function (line) {
    return [
      formatDate(line.date),
      (line.taxRate === REDUCED_RATE ? '※ ' : '') + line.item,
      String(line.quantity),
      formatYen(line.unitPriceYen),
      formatYen(line.amountYen),
    ];
  });
}

/** ひな形の {{名前}} に入れる値 */
function buildPlaceholders(invoice, settings) {
  var amount = invoice.amount;
  var rateLines = amount.byRate.map(function (r) {
    return r.rate + '%対象 ' + formatYen(r.subtotalYen) + '（消費税 ' + formatYen(r.taxYen) + '）';
  });
  return {
    '{{取引先名}}': invoice.clientName + ' ' + invoice.honorific,
    '{{請求番号}}': invoice.number,
    '{{発行日}}': formatDate(invoice.issueDate),
    '{{対象期間}}': invoice.year + '年' + invoice.month + '月分',
    '{{支払期限}}': formatDate(invoice.dueDate),
    '{{請求金額}}': formatYen(amount.totalYen),
    '{{税抜合計}}': formatYen(amount.subtotalYen),
    '{{消費税合計}}': formatYen(amount.taxYen),
    '{{税率ごとの内訳}}': rateLines.join('\n'),
    '{{発行者名}}': settings.issuerName,
    '{{登録番号}}': settings.registrationNumber,
    '{{住所}}': settings.address,
    '{{振込先}}': settings.bankAccount,
  };
}

function buildMail(invoice, settings) {
  var subject =
    '【請求書】' + invoice.year + '年' + invoice.month + '月分（' + settings.issuerName + '）';
  var body = [
    invoice.clientName,
    invoice.contactName + ' ' + invoice.honorific,
    '',
    'いつもお世話になっております。' + settings.issuerName + 'です。',
    invoice.year + '年' + invoice.month + '月分の請求書をお送りします。',
    '',
    '請求番号：' + invoice.number,
    'ご請求金額：' + formatYen(invoice.amount.totalYen) + '（税込）',
    'お支払期限：' + formatDate(invoice.dueDate),
    '',
    'ご確認のほど、よろしくお願いいたします。',
    '',
    settings.issuerName,
  ].join('\n');
  return { subject: subject, body: body };
}

/** 設定シート（A列：項目、B列：値）を読む */
function parseSettings(rows) {
  var map = {};
  rows.forEach(function (row) {
    map[String(row[0]).trim()] =
      row[1] === null || row[1] === undefined ? '' : String(row[1]).trim();
  });
  var settings = {
    issuerName: map['自社名'] || '',
    registrationNumber: map['登録番号'] || '',
    address: map['住所'] || '',
    bankAccount: map['振込先'] || '',
    folderName: map['保存フォルダ'] || '請求書',
  };
  if (!settings.issuerName) throw new Error('設定シートの「自社名」が空です');
  if (!isValidRegistrationNumber(settings.registrationNumber)) {
    throw new Error('設定シートの「登録番号」は T＋13桁 で入力してください');
  }
  return settings;
}

/** 取引先シート（見出しを除く）：コード, 取引先名, 担当者名, 敬称, メール */
function parseClients(rows) {
  var map = {};
  rows.forEach(function (row) {
    if (row[0] === '' || row[0] === null) return;
    map[String(row[0])] = {
      code: String(row[0]),
      name: String(row[1]),
      contactName: String(row[2]),
      honorific: String(row[3]) || '様',
      email: String(row[4]),
    };
  });
  return map;
}

if (typeof module !== 'undefined') {
  module.exports = {
    parseMonth: parseMonth,
    formatMonth: formatMonth,
    toDate: toDate,
    formatDate: formatDate,
    formatYen: formatYen,
    parseLines: parseLines,
    groupByClient: groupByClient,
    calcInvoice: calcInvoice,
    buildInvoiceNumber: buildInvoiceNumber,
    calcDueDate: calcDueDate,
    buildFileName: buildFileName,
    isValidRegistrationNumber: isValidRegistrationNumber,
    findMissingInvoiceItems: findMissingInvoiceItems,
    isAlreadyIssued: isAlreadyIssued,
    buildTableRows: buildTableRows,
    buildPlaceholders: buildPlaceholders,
    buildMail: buildMail,
    parseSettings: parseSettings,
    parseClients: parseClients,
  };
}
