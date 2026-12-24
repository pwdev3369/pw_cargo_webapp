/* ซิงก์ Google Sheets (2 ไฟล์) -> Supabase ตาราง customers
 * Project Settings > Script properties ใส่ SUPABASE_URL และ SUPABASE_SERVICE_KEY
 * (ใช้ legacy service_role key; ห้ามใส่คีย์นี้ในเว็บหรือ GitHub)
 * แล้วเลือกฟังก์ชัน setup กด Run หนึ่งครั้ง
 */
const SHEET_IDS = [
  '1XiGoycI3JY7M_95xuD2kCNprbWbGtxWRRCedpCsFZcg', // ชีตหลัก (ข้อมูลชนกันใช้ของชีตนี้)
  '1NqG0W3kmYJILG-uw4eY8EXuh88N8S-o8sH75dSNemp8'  // ชีตที่ 2 (เติมช่องว่าง/ลูกค้าที่ไม่มีในชีตหลัก)
];
const TAB = 'ข้อมูลลูกค้า';
const COLS = { code:'รหัสลูกค้า', name:'ชื่อลูกค้า', phone:'เบอรโทร', address:'ที่อยู่จัดส่ง',
               carrier:'ขนส่งที่เลือกใช้', note:'หมายเหตุ', map_url:'Map' };

function merge(tables) {
  const out = {};
  tables.forEach(values => {
    const head = values[0].map(h => String(h).trim());
    const idx = {};
    Object.keys(COLS).forEach(k => {
      idx[k] = head.indexOf(COLS[k]);
      if (idx[k] < 0) throw new Error('ไม่พบหัวตาราง: ' + COLS[k]);
    });
    values.slice(1).forEach(row => {
      const rec = {};
      Object.keys(COLS).forEach(k => rec[k] = String(row[idx[k]] || '').trim());
      if (!rec.code) return;
      const key = rec.code.toUpperCase();
      if (!out[key]) { out[key] = rec; return; }
      Object.keys(COLS).forEach(k => { if (!out[key][k]) out[key][k] = rec[k]; });
    });
  });
  return Object.keys(out).sort().map(k => out[k]);
}

function syncCustomers() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const rows = merge(SHEET_IDS.map(id => {
      const sh = SpreadsheetApp.openById(id).getSheetByName(TAB);
      if (!sh) throw new Error('ไม่พบแท็บ ' + TAB);
      return sh.getDataRange().getDisplayValues();
    }));
    const props = PropertiesService.getScriptProperties();
    const hash = Utilities.base64Encode(Utilities.computeDigest(
      Utilities.DigestAlgorithm.MD5, JSON.stringify(rows), Utilities.Charset.UTF_8));
    if (hash === props.getProperty('LAST_HASH')) return; // ชีตไม่เปลี่ยน ไม่ต้องส่ง

    const key = props.getProperty('SUPABASE_SERVICE_KEY');
    const now = new Date().toISOString();
    const res = UrlFetchApp.fetch(props.getProperty('SUPABASE_URL') + '/rest/v1/customers?on_conflict=code', {
      method: 'post',
      contentType: 'application/json',
      headers: { apikey: key, Authorization: 'Bearer ' + key, Prefer: 'resolution=merge-duplicates,return=minimal' },
      payload: JSON.stringify(rows.map(r => Object.assign({}, r, { updated_at: now }))),
      muteHttpExceptions: true
    });
    if (res.getResponseCode() >= 300) throw new Error(res.getResponseCode() + ' ' + res.getContentText());
    props.setProperty('LAST_HASH', hash);
    console.log('ส่งแล้ว ' + rows.length + ' ราย');
  } finally {
    lock.releaseLock();
  }
}

function setup() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('syncCustomers').timeBased().everyMinutes(1).create();
  syncCustomers();
}
