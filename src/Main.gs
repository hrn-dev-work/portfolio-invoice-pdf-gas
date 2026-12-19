/* global parseMonth, formatMonth, parseSettings, parseClients, parseLines, groupByClient, isAlreadyIssued, buildInvoiceNumber, calcDueDate, calcInvoice, findMissingInvoiceItems, buildMail, buildFileName, buildPlaceholders, buildTableRows, SAMPLE_SETTINGS, SAMPLE_CLIENTS, SAMPLE_LINES -- Logic.gs と SampleData.gs で定義（GASではファイルをまたいで共有される） */

/**
 * スプレッドシート・ドキュメント・Drive・Gmail とつなぐ部分。
 * 計算や判定は Logic.gs に置き、ここでは「読む → 呼ぶ → 書く」だけにする。
 * メールは Gmail の下書きを作るだけで、送信はしない。
 */

var SHEET = { settings: '設定', clients: '取引先', lines: '明細', log: '発行ログ' };
var LOG_HEADER = [
  '作成日時',
  '対象月',
  '取引先コード',
  '請求番号',
  '請求金額（円）',
  'PDF',
  '状態',
];
var TABLE_HEADER = ['日付', '品名', '数量', '単価', '金額（税抜）'];
var TEMPLATE_PROPERTY = 'TEMPLATE_DOC_ID';

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('請求書')
    .addItem('請求書を作る', 'createInvoices')
    .addSeparator()
    .addItem('① サンプルデータを入れる', 'loadSampleData')
    .addItem('② 請求書のひな形を作る', 'createTemplate')
    .addToUi();
}

function createInvoices() {
  var ui = SpreadsheetApp.getUi();
  var startedMs = Date.now();
  var ss = SpreadsheetApp.getActive();

  var answer = ui.prompt(
    '請求書を作る',
    '対象月を入力してください（例 2026-12）',
    ui.ButtonSet.OK_CANCEL,
  );
  if (answer.getSelectedButton() !== ui.Button.OK) return;
  var target = parseMonth(answer.getResponseText());
  var monthText = formatMonth(target.year, target.month);

  var settings = parseSettings(ss.getSheetByName(SHEET.settings).getDataRange().getValues());
  var clients = parseClients(ss.getSheetByName(SHEET.clients).getDataRange().getValues().slice(1));
  var lines = parseLines(ss.getSheetByName(SHEET.lines).getDataRange().getValues().slice(1));
  var logSheet = getOrCreateSheet_(ss, SHEET.log, LOG_HEADER);
  var logRows = logSheet.getDataRange().getValues().slice(1);

  var groups = groupByClient(lines, target.year, target.month);
  var codes = Object.keys(groups).sort();
  if (!codes.length) {
    ui.alert(monthText + ' の明細がありません。');
    return;
  }

  // 二重発行の確認：作成済みの取引先があれば、まとめて1回だけ聞く
  var issued = codes.filter(function (code) {
    return isAlreadyIssued(logRows, monthText, code);
  });
  if (issued.length) {
    var again = ui.alert(
      '作成済みの取引先があります',
      monthText +
        ' は次の取引先の請求書を作成済みです：' +
        issued.join('、') +
        '\nもう一度作りますか？（「いいえ」なら作成済みの取引先は飛ばします）',
      ui.ButtonSet.YES_NO_CANCEL,
    );
    if (again === ui.Button.CANCEL || again === ui.Button.CLOSE) return;
    if (again === ui.Button.NO) {
      codes = codes.filter(function (code) {
        return issued.indexOf(code) < 0;
      });
    }
  }

  var template = DriveApp.getFileById(getTemplateId_());
  var folder = getOrCreateFolderPath_([settings.folderName, monthText]);
  var results = codes.map(function (code, i) {
    return createOneInvoice_({
      code: code,
      sequence: i + 1,
      client: clients[code],
      lines: groups[code],
      target: target,
      settings: settings,
      template: template,
      folder: folder,
    });
  });

  results.forEach(function (r) {
    logSheet.appendRow([new Date(), monthText, r.code, r.number, r.totalYen, r.url, r.status]);
  });

  var seconds = Math.round((Date.now() - startedMs) / 100) / 10;
  var okCount = results.filter(function (r) {
    return r.status === '下書き作成済み';
  }).length;
  ui.alert(
    okCount +
      '件の請求書PDFとGmailの下書きを作りました（' +
      seconds +
      '秒）。\n' +
      '送信はしていません。Gmailの下書きを確認してから送ってください。' +
      (okCount < results.length ? '\n要確認の取引先は「発行ログ」を見てください。' : ''),
  );
}

/** 1社分。失敗しても止めずに「要確認」として返す（途中で止まって半端な状態にしない） */
function createOneInvoice_(job) {
  var base = { code: job.code, number: '', totalYen: '', url: '' };
  if (!job.client)
    return Object.assign(base, { status: '要確認：取引先シートにコードがありません' });

  var invoice = {
    year: job.target.year,
    month: job.target.month,
    number: buildInvoiceNumber(job.target.year, job.target.month, job.sequence),
    issueDate: new Date(),
    dueDate: calcDueDate(job.target.year, job.target.month),
    issuerName: job.settings.issuerName,
    registrationNumber: job.settings.registrationNumber,
    clientName: job.client.name,
    contactName: job.client.contactName,
    honorific: job.client.honorific,
    lines: job.lines,
    amount: calcInvoice(job.lines),
  };
  base.number = invoice.number;
  base.totalYen = invoice.amount.totalYen;

  var missing = findMissingInvoiceItems(invoice);
  if (missing.length)
    return Object.assign(base, { status: '要確認：' + missing.join('、') + ' が足りません' });

  try {
    var pdf = buildPdf_(invoice, job.settings, job.template, job.folder);
    var mail = buildMail(invoice, job.settings);
    GmailApp.createDraft(job.client.email, mail.subject, mail.body, {
      attachments: [pdf.getBlob()],
      name: job.settings.issuerName,
    });
    return Object.assign(base, { url: pdf.getUrl(), status: '下書き作成済み' });
  } catch (e) {
    console.error(e);
    return Object.assign(base, { status: '要確認：' + e.message });
  }
}

/** ひな形をコピーして差し込み、PDFにして保存する。コピーしたドキュメントはごみ箱へ */
function buildPdf_(invoice, settings, template, folder) {
  var fileName = buildFileName(invoice.year, invoice.month, invoice.clientName);
  var copy = template.makeCopy(fileName.replace(/\.pdf$/, ''), folder);
  try {
    var doc = DocumentApp.openById(copy.getId());
    var body = doc.getBody();
    var values = buildPlaceholders(invoice, settings);
    Object.keys(values).forEach(function (key) {
      body.replaceText(escapeRegExp_(key), values[key]);
    });
    insertTable_(body, [TABLE_HEADER].concat(buildTableRows(invoice.lines)));
    doc.saveAndClose();
    return folder.createFile(copy.getAs(MimeType.PDF).setName(fileName));
  } finally {
    copy.setTrashed(true);
  }
}

function insertTable_(body, rows) {
  var found = body.findText(escapeRegExp_('{{明細表}}'));
  if (!found) throw new Error('ひな形に {{明細表}} がありません');
  var paragraph = found.getElement().getParent();
  var index = body.getChildIndex(paragraph);
  var table = body.insertTable(index, rows);
  table.getRow(0).editAsText().setBold(true);
  // 列の幅（ポイント）。品名を広くして、折り返しを減らす
  [80, 190, 45, 78, 90].forEach(function (width, i) {
    table.setColumnWidth(i, width);
  });
  for (var r = 1; r < rows.length; r++) {
    for (var c = 2; c < 5; c++) {
      table
        .getCell(r, c)
        .getChild(0)
        .asParagraph()
        .setAlignment(DocumentApp.HorizontalAlignment.RIGHT);
    }
  }
  paragraph.removeFromParent();
}

function escapeRegExp_(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getTemplateId_() {
  var id = PropertiesService.getScriptProperties().getProperty(TEMPLATE_PROPERTY);
  if (!id)
    throw new Error(
      'ひな形がありません。メニュー「② 請求書のひな形を作る」を先に実行してください。',
    );
  return id;
}

function getOrCreateFolderPath_(names) {
  var folder = DriveApp.getRootFolder();
  names.forEach(function (name) {
    var it = folder.getFoldersByName(name);
    folder = it.hasNext() ? it.next() : folder.createFolder(name);
  });
  return folder;
}

function getOrCreateSheet_(ss, name, header) {
  var sheet = ss.getSheetByName(name);
  if (sheet) return sheet;
  sheet = ss.insertSheet(name);
  sheet.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
  return sheet;
}

/** 請求書のひな形（Googleドキュメント）を作る。デザインは後からドキュメントで自由に直せる */
function createTemplate() {
  var doc = DocumentApp.create('請求書のひな形（架空）');
  var body = doc.getBody();
  body.setMarginTop(48).setMarginBottom(48).setMarginLeft(56).setMarginRight(56);
  body.clear();

  body
    .appendParagraph('請求書')
    .setHeading(DocumentApp.ParagraphHeading.TITLE)
    .setAlignment(DocumentApp.HorizontalAlignment.CENTER);
  body
    .appendParagraph('請求番号：{{請求番号}}　発行日：{{発行日}}')
    .setAlignment(DocumentApp.HorizontalAlignment.RIGHT);
  body.appendParagraph('{{取引先名}}').setHeading(DocumentApp.ParagraphHeading.HEADING2);
  body.appendParagraph('{{対象期間}}のご請求は次のとおりです。');
  body
    .appendParagraph('ご請求金額　{{請求金額}}（税込）')
    .setHeading(DocumentApp.ParagraphHeading.HEADING1);
  body.appendParagraph('お支払期限：{{支払期限}}');
  body.appendParagraph('{{明細表}}');
  body.appendParagraph('※ は軽減税率（8%）の対象です。');
  body
    .appendParagraph('税抜合計 {{税抜合計}}　消費税 {{消費税合計}}')
    .setAlignment(DocumentApp.HorizontalAlignment.RIGHT);
  body.appendParagraph('{{税率ごとの内訳}}').setAlignment(DocumentApp.HorizontalAlignment.RIGHT);
  body.appendParagraph('');
  body.appendParagraph('{{発行者名}}').editAsText().setBold(true);
  body.appendParagraph('登録番号：{{登録番号}}').editAsText().setBold(false);
  body.appendParagraph('{{住所}}');
  body.appendParagraph('お振込先：{{振込先}}');
  body.appendParagraph('');
  body.appendParagraph('この請求書は見本です。会社名・登録番号・振込先はすべて架空です。');
  doc.saveAndClose();

  PropertiesService.getScriptProperties().setProperty(TEMPLATE_PROPERTY, doc.getId());
  SpreadsheetApp.getUi().alert(
    'ひな形を作りました：\n' +
      doc.getUrl() +
      '\nデザインはこのドキュメントで直せます（{{ }} の部分は残してください）。',
  );
}

function loadSampleData() {
  var ss = SpreadsheetApp.getActive();
  [
    [SHEET.settings, SAMPLE_SETTINGS, false],
    [SHEET.clients, SAMPLE_CLIENTS, true],
    [SHEET.lines, SAMPLE_LINES, true],
  ].forEach(function (item) {
    var sheet = ss.getSheetByName(item[0]) || ss.insertSheet(item[0]);
    sheet.clearContents();
    sheet.getRange(1, 1, item[1].length, item[1][0].length).setValues(item[1]);
    if (item[2]) sheet.getRange(1, 1, 1, item[1][0].length).setFontWeight('bold');
  });
  ss.getSheetByName(SHEET.lines).getRange('A:A').setNumberFormat('yyyy/mm/dd');
  getOrCreateSheet_(ss, SHEET.log, LOG_HEADER);
  SpreadsheetApp.getUi().alert('サンプルデータを入れました（すべて架空です）。');
}
