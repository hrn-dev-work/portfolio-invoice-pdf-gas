// ESLint（@eslint/js の recommended）。GASのファイル（.gs）はスクリプトとして読む
const js = require('@eslint/js');
const globals = require('globals');

const gasGlobals = {
  SpreadsheetApp: 'readonly',
  FormApp: 'readonly',
  GmailApp: 'readonly',
  MailApp: 'readonly',
  UrlFetchApp: 'readonly',
  LockService: 'readonly',
  PropertiesService: 'readonly',
  ScriptApp: 'readonly',
  Session: 'readonly',
  Utilities: 'readonly',
  Logger: 'readonly',
  DocumentApp: 'readonly',
  DriveApp: 'readonly',
  MimeType: 'readonly',
  console: 'readonly',
};

module.exports = [
  js.configs.recommended,
  {
    files: ['src/**/*.gs'],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'script',
      globals: { ...gasGlobals, module: 'writable' },
    },
    // メニューやトリガーから呼ばれる関数は、コードの中では使われていないように見える
    rules: { 'no-unused-vars': ['error', { vars: 'local' }] },
  },
  {
    files: ['test/**/*.js', 'sample/**/*.js', 'eslint.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
];
