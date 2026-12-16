/**
 * Apps Script 서비스 흉내 (테스트 전용).
 * SpreadsheetApp · CacheService · PropertiesService · LockService · Utilities · ContentService · Logger
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class Range {
  constructor(sheet, row, col, nr, nc) { Object.assign(this, { sheet, row, col, nr, nc }); }
  getValues() {
    const out = [];
    for (let r = 0; r < this.nr; r++) {
      const line = [];
      for (let c = 0; c < this.nc; c++) {
        const v = (this.sheet.data[this.row - 1 + r] || [])[this.col - 1 + c];
        line.push(v === undefined || v === null ? '' : v);
      }
      out.push(line);
    }
    return out;
  }
  getValue() { return this.getValues()[0][0]; }
  setValues(vals) {
    if (vals.length !== this.nr || vals[0].length !== this.nc) throw new Error('range size mismatch ' + vals.length + 'x' + vals[0].length + ' vs ' + this.nr + 'x' + this.nc);
    for (let r = 0; r < this.nr; r++) {
      const i = this.row - 1 + r;
      while (this.sheet.data.length <= i) this.sheet.data.push([]);
      for (let c = 0; c < this.nc; c++) this.sheet.data[i][this.col - 1 + c] = vals[r][c];
    }
    return this;
  }
  setValue(v) { return this.setValues([[v]]); }
  clearContent() { return this.setValues(Array.from({ length: this.nr }, () => Array(this.nc).fill(''))); }
}

class Sheet {
  constructor(name, data) { this.name = name; this.data = (data || []).map((r) => r.slice()); this.hidden = false; }
  getName() { return this.name; }
  getLastRow() {
    for (let i = this.data.length - 1; i >= 0; i--) if ((this.data[i] || []).some((v) => v !== '' && v !== null && v !== undefined)) return i + 1;
    return 0;
  }
  getLastColumn() { return this.data.reduce((m, r) => Math.max(m, (r || []).length), 0); }
  getRange(row, col, nr, nc) {
    if (row < 1 || col < 1) throw new Error('bad range');
    return new Range(this, row, col, nr || 1, nc || 1);
  }
  appendRow(vals) { this.data.splice(this.getLastRow(), 0, vals.slice()); }
  deleteRow(r) { this.data.splice(r - 1, 1); }
  setFrozenRows() {}
  hideSheet() { this.hidden = true; }
}

class Spreadsheet {
  constructor(name, tabs) { this.name = name; this.sheets = Object.keys(tabs).map((k) => new Sheet(k, tabs[k])); }
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
  getSheets() { return this.sheets; }
  insertSheet(n) { const s = new Sheet(n, []); this.sheets.push(s); return s; }
  getSpreadsheetTimeZone() { return 'Asia/Seoul'; }
  getId() { return 'TEST_ID'; }
  getName() { return this.name; }
  getUrl() { return 'https://example.invalid/sheet'; }
}

function pad(n) { return String(n).padStart(2, '0'); }
function formatDate(d, tz, fmt) {
  const k = new Date(d.getTime() + 9 * 3600e3); // Asia/Seoul 고정
  const map = { yyyy: k.getUTCFullYear(), yy: String(k.getUTCFullYear()).slice(2), MM: pad(k.getUTCMonth() + 1), dd: pad(k.getUTCDate()),
    HH: pad(k.getUTCHours()), mm: pad(k.getUTCMinutes()), ss: pad(k.getUTCSeconds()) };
  return fmt.replace(/yyyy|yy|MM|dd|HH|mm|ss/g, (t) => map[t]);
}

/** Code.gs 를 새 샌드박스에 올린다. tabs = { 탭이름: 2차원 배열 }, props = 스크립트 속성 */
function load(tabs, props, opts) {
  const o = opts || {};
  const ss = new Spreadsheet(o.name || '앤드마치_판매내역', tabs);
  const store = Object.assign({}, props || {});
  const cache = {};
  const logs = [];
  const sandbox = {
    console,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => ss },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in store ? store[k] : null), setProperty: (k, v) => { store[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: (k) => (o.cache ? cache[k] || null : null), put: (k, v) => { cache[k] = v; }, remove: (k) => { delete cache[k]; }, removeAll: (ks) => ks.forEach((k) => delete cache[k]) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { formatDate },
    ContentService: { MimeType: { JSON: 'json', JAVASCRIPT: 'js' }, createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }) },
    Logger: { log: (...a) => logs.push(a.join(' ')) }
  };
  vm.createContext(sandbox);
  const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
  vm.runInContext(code + '\n;this.__exports = { answer_, validateOrder_, normStatus_, loadSkuIndex_, CORE_, itemKey_, taskKeyFromTitle_, readTasks_ };', sandbox);
  const api = {
    ss, store, logs, sb: sandbox, x: sandbox.__exports,
    get: (params) => JSON.parse(sandbox.doGet({ parameter: params }).text),
    post: (body) => JSON.parse(sandbox.doPost({ parameter: {}, postData: { contents: JSON.stringify(body) } }).text),
    run: (fn, ...args) => sandbox[fn](...args)
  };
  return api;
}

module.exports = { load, Spreadsheet, Sheet };
