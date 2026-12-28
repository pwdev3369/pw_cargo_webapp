/**
 * PW Cargo - สร้างแท็บรายงานส่งมอบใน Google Sheets จากปุ่มบนเว็บ
 * ติดตั้ง: สร้างโปรเจกต์ Apps Script ใหม่ วางไฟล์นี้ เลือกฟังก์ชัน setup แล้วกด Run หนึ่งครั้ง
 * จากนั้น Deploy > New deployment > Web app > Execute as: Me, Who has access: Anyone
 * ใครก็เรียก URL ได้ แต่จะเขียนได้เฉพาะคนที่ล็อกอินเว็บและมีสิทธิ์ (ตรวจกับ Supabase ทุกครั้ง)
 */
var SUPABASE_URL = 'https://iryrzrcegspzrswzxsls.supabase.co';
var SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlyeXJ6cmNlZ3NwenJzd3p4c2xzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgxMDg1MDksImV4cCI6MjExMzY4NDUwOX0.XsRmNB1F5fXj_78RUyAa7wvzkaBXnqvPUGQ9gw_Y8Ks'; // คีย์สาธารณะ ตัวเดียวกับใน config.js

function setup() {
  var ss = reportFile_();
  UrlFetchApp.fetch(SUPABASE_URL, { muteHttpExceptions: true }); // ขอสิทธิ์เชื่อมต่อภายนอก
  Logger.log('ไฟล์รายงาน: ' + ss.getUrl());
}

function reportFile_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('REPORT_SHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  var ss = SpreadsheetApp.create('PW Cargo รายงานส่งมอบ');
  props.setProperty('REPORT_SHEET_ID', ss.getId());
  return ss;
}

function isStaff_(token) {
  if (!token) return false;
  var res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/is_staff', {
    method: 'post', contentType: 'application/json', payload: '{}', muteHttpExceptions: true,
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + token }
  });
  return res.getResponseCode() === 200 && res.getContentText().trim() === 'true';
}

// กันข้อความกลายเป็นสูตร
function safe_(v) {
  var s = String(v == null ? '' : v);
  return /^[=+]/.test(s) ? "'" + s : s;
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    if (!isStaff_(data.token)) return reply_({ error: 'บัญชีนี้ไม่มีสิทธิ์สร้างรายงาน' });
    var rows = data.rows || [];
    if (!rows.length || rows.length > 3000 || (data.head || []).length !== 6) return reply_({ error: 'ข้อมูลรายงานไม่ถูกต้อง' });

    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var ss = reportFile_();
      var base = String(data.date || 'report').replace(/[^0-9-]/g, '') || 'report';
      var name = base;
      for (var i = 2; ss.getSheetByName(name); i++) name = base + ' (' + i + ')';
      var sh = ss.insertSheet(name, 0);

      var values = [[safe_(data.title), '', '', '', '', ''], data.head.map(safe_)];
      var groupRows = [];
      rows.forEach(function (r) {
        if (r.group) { groupRows.push(values.length + 1); values.push([safe_(r.group), '', '', '', '', '']); }
        else values.push([0, 1, 2, 3, 4, 5].map(function (k) { return safe_(r.cells[k]); }));
      });
      var range = sh.getRange(1, 1, values.length, 6);
      range.setNumberFormat('@').setValues(values)
        .setBorder(true, true, true, true, true, true)
        .setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true).setFontSize(10);
      sh.getRange(1, 1, 1, 6).merge().setFontSize(14).setFontWeight('bold');
      sh.getRange(2, 1, 1, 6).setFontWeight('bold');
      groupRows.forEach(function (n) { sh.getRange(n, 1, 1, 6).merge().setFontWeight('bold').setBackground('#eeeeee'); });
      [110, 100, 180, 360, 70, 140].forEach(function (w, k) { sh.setColumnWidth(k + 1, w); });
      sh.setFrozenRows(2);
      return reply_({ url: ss.getUrl() + '#gid=' + sh.getSheetId(), name: name });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return reply_({ error: String(err && err.message || err) });
  }
}
