/* PW Cargo WebApp - app.js
 * ทำงานได้ 2 โหมด:
 * - เชื่อม Supabase: เก็บข้อมูลกลาง (หลายคนใช้ร่วมกัน)
 * - โหมดเครื่องนี้: เก็บใน localStorage (ใช้ลอง/กรณีฉุกเฉิน)
 */
(function () {
  'use strict';

  const CFG = window.PW_CONFIG || {};
  const LS_CFG = 'pw_cfg';
  const LS_LOCAL = 'pw_local_db_v1';

  const DEFAULT_TRIPS = ['คัน 1 (พี่บอล)', 'คัน 2 (พี่เจมส์)'];
  const PICKUP = 'ลูกค้ามารับ';
  const DEFAULT_ROUNDS = Array.isArray(CFG.DEFAULT_ROUNDS) && CFG.DEFAULT_ROUNDS.length
    ? CFG.DEFAULT_ROUNDS : ['รอบ 1', 'รอบ 2', 'รอบ 3'];
  const DEFAULT_CARRIERS = ['ขนส่งมะม่วง', 'ขนส่งก้าวเจริญ', 'ขนส่งหาดใหญ่เอ็กซ์เพรส', 'แฟลช', 'แกร๊ป', 'เข้ารับเอง'];

  // ---------- state ----------
  const state = {
    sb: null,
    mode: 'local', // 'supabase' | 'local'
    hasShipColumn: false,
    history: [],
    labelSkip: new Set(), // id ที่ติ๊กออก (รายการใหม่จึงถูกเลือกไว้ก่อน)
    stockStatus: 'ALL',
    stockSort: { key: 'delivery_date', dir: 1 },
    stockSel: new Set(),
    hasRoundColumn: false, // ตรวจว่าฐานข้อมูลมีคอลัมน์ round แล้วหรือยัง
    customers: [],
    deliveries: [],
    trips: [...DEFAULT_TRIPS],
    rounds: [...DEFAULT_ROUNDS],
    settings: { sender_name: 'ผู้ส่ง PW Cargo', sender_phone: '099-5496396' },
    entryGroup: 'ALL',
    labelGroup: 'ALL',
    editingDeliveryId: null,
    editingCustomerCode: null,
  };

  // ---------- helpers ----------
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  const todayISO = () => {
    const d = new Date(); const p = (n)=>String(n).padStart(2,'0');
    return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`;
  };
  const fmtThaiDate = (iso) => {
    const m = String(iso||'').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return iso || '-';
    return `${m[3]}/${m[2]}/${m[1]}`;
  };
  const groupOf = (code) => {
    const u = String(code||'').trim().toUpperCase();
    if (u.startsWith('PW')) return 'PW';
    if (u.startsWith('KD')) return 'KD';
    if (u.startsWith('GN')) return 'GN';
    return 'อื่นๆ';
  };
  const carrierGroupOf = (carrier) => {
    const c = String(carrier||'').toLowerCase();
    if (!c) return 'ขนส่ง';
    if (c.includes('แฟลช') || c.includes('flash')) return 'แฟลช';
    if (c.includes('แกร') || c.includes('grab')) return 'แกร๊ป';
    return 'ขนส่ง';
  };
  const normPhone = (p) => String(p||'').replace(/[^0-9+]/g,'');
  const uid = () => {
    const d = new Date(); const p=(n)=>String(n).padStart(2,'0');
    return `DLV-${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${Math.random().toString(36).slice(2,7).toUpperCase()}`;
  };
  function toast(msg, ms=2800){
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._tm); toast._tm = setTimeout(()=>t.classList.remove('show'), ms);
  }
  function setConn(status, text){
    $('connDot').className = 'dot ' + (status||'warn');
    $('connText').textContent = text;
  }

  // ---------- config ----------
  function loadCfg(){
    let local = {};
    try { local = JSON.parse(localStorage.getItem(LS_CFG) || '{}'); } catch(e){}
    return {
      url: local.url || CFG.SUPABASE_URL || '',
      key: local.key || CFG.SUPABASE_ANON_KEY || '',
    };
  }
  function saveCfgLocal(url, key){
    localStorage.setItem(LS_CFG, JSON.stringify({url, key}));
  }
  function isConfigured(cfg){
    return cfg.url && cfg.key && !cfg.url.includes('YOUR_PROJECT') && !cfg.key.includes('YOUR_SUPABASE');
  }

  // ---------- local db fallback ----------
  function loadLocalDb(){
    try { return JSON.parse(localStorage.getItem(LS_LOCAL) || 'null'); } catch(e){ return null; }
  }
  function saveLocalDb(){
    localStorage.setItem(LS_LOCAL, JSON.stringify({
      customers: state.customers, deliveries: state.deliveries, trips: state.trips, rounds: state.rounds, settings: state.settings
    }));
  }
  function ensureLocalSeed(){
    const db = loadLocalDb();
    if (db && (db.customers?.length || db.deliveries?.length)){
      state.customers = db.customers || [];
      state.deliveries = db.deliveries || [];
      state.trips = db.trips?.length ? db.trips : [...DEFAULT_TRIPS];
      state.rounds = db.rounds?.length ? db.rounds : [...DEFAULT_ROUNDS];
      state.settings = db.settings || state.settings;
      return;
    }
    state.customers = [];
    state.deliveries = [];
    state.trips = [...DEFAULT_TRIPS];
    state.rounds = [...DEFAULT_ROUNDS];
    saveLocalDb();
  }

  // ---------- supabase ----------
  function initSupabase(){
    const cfg = loadCfg();
    $('cfgUrl').value = cfg.url || '';
    $('cfgKey').value = cfg.key || '';
    if (!isConfigured(cfg)){
      state.mode = 'local';
      setConn('warn', 'โหมดเครื่องนี้ (ยังไม่ต่อ Supabase)');
      $('cfgStatus').className = 'notice';
      $('cfgStatus').textContent = 'ยังไม่ได้ตั้งค่า Supabase — ตอนนี้ข้อมูลจะเก็บในเครื่องนี้เครื่องเดียว (ใช้ลองระบบได้). ถ้าต้องการให้หลายคนใช้ข้อมูลร่วมกัน ให้ใส่ URL และ anon key แล้วกดบันทึก/ทดสอบ.';
      ensureLocalSeed();
      return;
    }
    try{
      state.sb = window.supabase.createClient(cfg.url, cfg.key);
      state.mode = 'supabase';
      setConn('warn', 'กำลังเชื่อมต่อ Supabase...');
      $('cfgStatus').className = 'notice ok';
      $('cfgStatus').textContent = 'มีค่า Supabase แล้ว กำลังโหลดข้อมูล...';
    }catch(e){
      console.error(e);
      state.mode = 'local';
      setConn('err', 'ตั้งค่า Supabase ไม่ถูกต้อง');
      $('cfgStatus').className = 'notice err';
      $('cfgStatus').textContent = 'เชื่อมต่อ Supabase ไม่ได้: ' + (e.message||e) + ' (กำลังใช้โหมดเครื่องนี้แทน)';
      ensureLocalSeed();
    }
  }

  // รายการล่าสุด + ของค้างโกดังทั้งหมด (Supabase ส่งได้ครั้งละไม่เกิน 1000 แถว จึงดึงเป็นชุด)
  async function fetchDeliveries(){
    const recent = await state.sb.from('deliveries').select('*').order('created_at', {ascending:false}).limit(1000);
    if (recent.error) return recent;
    const byId = new Map((recent.data||[]).map(r=>[r.id, r]));
    for (let from=0; ; from+=1000){
      const res = await state.sb.from('deliveries').select('*').in('status',['ของอยู่โกดัง','กำลังส่ง']).order('id').range(from, from+999);
      if (res.error) return res;
      (res.data||[]).forEach(r=>byId.set(r.id, r));
      if ((res.data||[]).length < 1000) break;
    }
    return { data: [...byId.values()].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))) };
  }

  async function loadAll(){
    if (state.mode !== 'supabase'){ renderAll(); return; }
    try{
      setConn('warn','กำลังโหลดข้อมูล...');
      const [cRes, dRes, tRes, sRes] = await Promise.all([
        state.sb.from('customers').select('*').order('code', {ascending:true}).limit(5000),
        fetchDeliveries(),
        state.sb.from('trips').select('*').order('sort_order', {ascending:true}),
        state.sb.from('app_settings').select('*'),
      ]);
      if (cRes.error) throw cRes.error;
      if (dRes.error) throw dRes.error;
      state.customers = (cRes.data||[]).map(normalizeCustomer);
      state.deliveries = (dRes.data||[]).map(normalizeDelivery);
      if (!tRes.error && tRes.data && tRes.data.length) state.trips = tRes.data.filter(t=>t.active!==false).map(t=>t.name);
      if (!sRes.error && sRes.data){
        sRes.data.forEach(r=>{ if (r.key && r.value != null) state.settings[r.key] = r.value; });
      }
      // ตรวจว่าตาราง deliveries มีคอลัมน์ round แล้วหรือยัง (ถ้ายังไม่มี จะไม่ส่งคอลัมน์นี้ตอนบันทึก)
      const rProbe = await state.sb.from('deliveries').select('round').limit(1);
      state.hasRoundColumn = !rProbe.error;
      state.hasShipColumn = !(await state.sb.from('deliveries').select('ship_date').limit(1)).error;
      setConn('ok', `เชื่อมต่อแล้ว (Supabase) · ลูกค้า ${state.customers.length} ราย`);
      $('cfgStatus').className = 'notice ok';
      $('cfgStatus').textContent = `เชื่อมต่อ Supabase สำเร็จ — ลูกค้า ${state.customers.length} ราย, รายการส่ง ${state.deliveries.length} ราย`;
      if (!state.hasRoundColumn){
        $('cfgStatus').className = 'notice';
        $('cfgStatus').textContent += ' | หมายเหตุ: ฐานข้อมูลยังไม่มีคอลัมน์ "รอบรถ" ให้รันไฟล์ supabase/add-round.sql ใน Supabase SQL Editor ครั้งเดียว';
      }
      renderAll();
    }catch(e){
      console.error(e);
      setConn('err','เชื่อมต่อ Supabase ไม่ได้');
      $('cfgStatus').className = 'notice err';
      $('cfgStatus').textContent = 'โหลดจาก Supabase ไม่ได้: ' + (e.message||e) + ' — ตรวจสอบว่าได้รัน schema.sql แล้ว และ URL/key ถูกต้อง';
      // fallback to local so app still usable
      if (!state.customers.length) ensureLocalSeed();
      renderAll();
    }
  }

  function normalizeCustomer(r){
    return {
      code: String(r.code||'').trim(),
      name: String(r.name||'').trim(),
      phone: String(r.phone||'').trim(),
      address: String(r.address||'').trim(),
      carrier: String(r.carrier||'').trim(),
      note: String(r.note||'').trim(),
      map_url: String(r.map_url||'').trim(),
      customer_group: r.customer_group || groupOf(r.code),
    };
  }
  function normalizeDelivery(r){
    return {
      id: String(r.id||''),
      delivery_date: String(r.delivery_date||'').slice(0,10),
      customer_group: r.customer_group || groupOf(r.code),
      code: String(r.code||'').trim(),
      name: String(r.name||'').trim(),
      phone: String(r.phone||'').trim(),
      address: String(r.address||'').trim(),
      carrier: String(r.carrier||'').trim(),
      carrier_group: r.carrier_group || carrierGroupOf(r.carrier),
      qty: Number(r.qty)||1,
      note: String(r.note||'').trim(),
      status: r.status || 'ของอยู่โกดัง',
      created_at: r.created_at || '',
      trip: String(r.trip||'').trim(),
      round: String(r.round||'').trim(),
      box_id: String(r.box_id||'').trim(),
      product_code: String(r.product_code||'').trim(),
      created_by: String(r.created_by||'').trim(),
      ship_date: String(r.ship_date||'').slice(0,10),
    };
  }
  // ---------- CRUD ----------
  async function upsertCustomer(customer){
    const row = normalizeCustomer(customer);
    row.customer_group = groupOf(row.code);
    if (state.mode === 'supabase'){
      const { error } = await state.sb.from('customers').upsert({
        code: row.code, name: row.name, phone: row.phone, address: row.address,
        carrier: row.carrier, note: row.note, map_url: row.map_url, updated_at: new Date().toISOString()
      }, { onConflict: 'code' });
      if (error) throw error;
    }
    const idx = state.customers.findIndex(c=>c.code.toLowerCase()===row.code.toLowerCase());
    if (idx>=0) state.customers[idx] = row; else state.customers.push(row);
    state.customers.sort((a,b)=>a.code.localeCompare(b.code,'th'));
    if (state.mode!=='supabase') saveLocalDb();
    return row;
  }
  async function deleteCustomer(code){
    if (state.mode === 'supabase'){
      const { error } = await state.sb.from('customers').delete().eq('code', code);
      if (error) throw error;
    }
    state.customers = state.customers.filter(c=>c.code!==code);
    if (state.mode!=='supabase') saveLocalDb();
  }

  async function addDelivery(payload){
    const row = normalizeDelivery(payload);
    if (!row.id) row.id = uid();
    if (!row.created_at) row.created_at = new Date().toISOString();
    row.customer_group = groupOf(row.code);
    row.carrier_group = carrierGroupOf(row.carrier);
    row.ship_date = row.status === 'ของอยู่โกดัง' ? '' : (row.ship_date || row.delivery_date);
    if (state.mode === 'supabase'){
      const payload = {
        id: row.id, delivery_date: row.delivery_date, customer_group: row.customer_group,
        code: row.code, name: row.name, phone: row.phone, address: row.address,
        carrier: row.carrier, carrier_group: row.carrier_group, qty: row.qty, note: row.note,
        status: row.status, created_at: row.created_at, trip: row.trip, box_id: row.box_id,
        product_code: row.product_code, created_by: row.created_by
      };
      if (state.hasRoundColumn) payload.round = row.round;
      if (state.hasShipColumn) payload.ship_date = row.ship_date || null;
      const { error } = await state.sb.from('deliveries').insert(payload);
      if (error) throw error;
    }
    state.deliveries.unshift(row);
    if (state.mode!=='supabase') saveLocalDb();
    return row;
  }
  async function updateDelivery(id, patch){
    const idx = state.deliveries.findIndex(d=>d.id===id);
    if (idx<0) throw new Error('ไม่พบรายการ');
    const row = normalizeDelivery({ ...state.deliveries[idx], ...patch, id });
    row.customer_group = groupOf(row.code);
    row.carrier_group = carrierGroupOf(row.carrier);
    row.ship_date = row.status === 'ของอยู่โกดัง' ? '' : (row.ship_date || todayISO());
    if (state.mode === 'supabase'){
      const payload = {
        delivery_date: row.delivery_date, customer_group: row.customer_group,
        code: row.code, name: row.name, phone: row.phone, address: row.address,
        carrier: row.carrier, carrier_group: row.carrier_group, qty: row.qty, note: row.note,
        status: row.status, trip: row.trip, box_id: row.box_id, product_code: row.product_code
      };
      if (state.hasRoundColumn) payload.round = row.round;
      if (state.hasShipColumn) payload.ship_date = row.ship_date || null;
      const { error } = await state.sb.from('deliveries').update(payload).eq('id', id);
      if (error) throw error;
    }
    state.deliveries[idx] = row;
    if (state.mode!=='supabase') saveLocalDb();
    return row;
  }
  // แก้หลายรายการในคำสั่งเดียว (สำเร็จทั้งหมดหรือไม่เปลี่ยนเลย)
  async function patchDeliveries(ids, patch){
    if (state.mode === 'supabase'){
      const payload = { ...patch };
      if ('ship_date' in payload){ if (state.hasShipColumn) payload.ship_date = payload.ship_date || null; else delete payload.ship_date; }
      if (!state.hasRoundColumn) delete payload.round;
      const { data, error } = await state.sb.from('deliveries').update(payload).in('id', ids).select('id');
      if (error) throw error;
      if ((data||[]).length !== ids.length){ await refreshStock(); throw new Error('บางรายการถูกลบหรือเปลี่ยนไปแล้ว ตรวจรายการอีกครั้ง'); }
    }
    state.deliveries.forEach(d=>{ if (ids.includes(d.id)) Object.assign(d, patch); });
    if (state.mode!=='supabase') saveLocalDb();
  }
  async function deleteDelivery(id){
    if (state.mode === 'supabase'){
      const { error } = await state.sb.from('deliveries').delete().eq('id', id);
      if (error) throw error;
    }
    state.deliveries = state.deliveries.filter(d=>d.id!==id);
    if (state.mode!=='supabase') saveLocalDb();
  }

  async function saveSettingsToDb(){
    if (state.mode !== 'supabase') { saveLocalDb(); return; }
    const rows = Object.entries(state.settings).map(([key,value])=>({key, value:String(value??'')}));
    const { error } = await state.sb.from('app_settings').upsert(rows, {onConflict:'key'});
    if (error) throw error;
  }

  // ---------- render ----------
  function renderAll(){
    renderTrips();
    renderRounds();
    renderCarrierDatalist();
    renderEntryList();
    renderLabelSheet();
    renderReport();
    renderStock();
    renderCustomerDir();
    syncSettingsForm();
  }

  function syncSettingsForm(){
    $('setSenderName').value = state.settings.sender_name || 'ผู้ส่ง PW Cargo';
    $('setSenderPhone').value = state.settings.sender_phone || '';
  }

  function fillSelect(id, allText, values){
    const keep = $(id).value;
    $(id).innerHTML = `<option value="ALL">${allText}</option>` + values.map(v=>`<option value="${esc(v)}">${esc(v)}</option>`).join('');
    if (values.includes(keep)) $(id).value = keep;
  }
  function renderTrips(){
    const opts = '<option value="">- เลือก -</option>' + state.trips.map(t=>`<option value="${esc(t)}">${esc(t)}</option>`).join('');
    $('fTrip').innerHTML = opts;
    const optsAll = '<option value="ALL">ทุกคัน/เที่ยว</option>' + [...state.trips, PICKUP].map(t=>`<option value="${esc(t)}">${esc(t)}</option>`).join('');
    $('labelTrip').innerHTML = '<option value="ALL">ทุกคัน</option>' + [...state.trips, PICKUP].map(t=>`<option value="${esc(t)}">${esc(t)}</option>`).join('');
    $('reportTrip').innerHTML = optsAll;
    fillSelect('stockTrip', 'ทุกคัน', [...state.trips, PICKUP]);
    fillSelect('histTrip', 'ทุกคัน', [...state.trips, PICKUP]);
  }

  function renderRounds(){
    const opts = '<option value="">- เลือก -</option>' + state.rounds.map(r=>`<option value="${esc(r)}">${esc(r)}</option>`).join('');
    const keepForm = $('fRound').value;
    $('fRound').innerHTML = opts;
    if (state.rounds.includes(keepForm)) $('fRound').value = keepForm;
    const keepLabel = $('labelRound').value || 'ALL';
    const keepReport = $('reportRound').value || 'ALL';
    const filterOpts = '<option value="ALL">ทุกรอบ</option>' + state.rounds.map(r=>`<option value="${esc(r)}">${esc(r)}</option>`).join('');
    $('labelRound').innerHTML = filterOpts;
    $('reportRound').innerHTML = filterOpts;
    fillSelect('stockRound', 'ทุกรอบ', state.rounds);
    if (state.rounds.includes(keepLabel)) $('labelRound').value = keepLabel;
    if (state.rounds.includes(keepReport)) $('reportRound').value = keepReport;
  }

  function renderCarrierDatalist(){
    const set = new Set(DEFAULT_CARRIERS);
    state.customers.forEach(c=>{ if(c.carrier) set.add(c.carrier.trim()); });
    state.deliveries.forEach(d=>{ if(d.carrier) set.add(d.carrier.trim()); });
    const list = Array.from(set).filter(Boolean).sort((a,b)=>a.localeCompare(b,'th'));
    $('carrierList').innerHTML = list.map(c=>`<option value="${esc(c)}">`).join('');
    // label/report carrier filters
    const opts = '<option value="ALL">ทุกขนส่ง</option>' + list.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
    const keepL = $('labelCarrier').value;
    $('labelCarrier').innerHTML = opts;
    if (keepL) $('labelCarrier').value = keepL;
    fillSelect('stockCarrier', 'ทุกขนส่ง', list);
  }

  function getSelectedDate(){ return $('entryDate').value || todayISO(); }

  function renderEntryList(){
    const date = getSelectedDate();
    const q = ($('entryFilterText').value||'').trim().toLowerCase();
    const items = state.deliveries.filter(d=>{
      if (d.delivery_date !== date) return false;
      if (state.entryGroup !== 'ALL' && d.customer_group !== state.entryGroup) return false;
      if (q){
        const hay = [d.code,d.name,d.phone,d.box_id,d.trip,d.round,d.carrier,d.note].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    $('entryCount').textContent = `(${items.length})`;
    const el = $('entryList');
    if (!items.length){ el.innerHTML = '<div class="empty">ยังไม่มีรายการในวันที่นี้</div>'; return; }
    el.innerHTML = items.map(d=>{
      const stClass = d.status==='ส่งแล้ว'?'st-done':(d.status==='กำลังส่ง'?'st-ship':'st-wait');
      const gClass = d.customer_group==='PW'?'b-pw':d.customer_group==='KD'?'b-kd':d.customer_group==='GN'?'b-gn':'b-other';
      return `<div class="item">
        <div class="item-main">
          <div class="item-title">
            <span class="badge ${gClass}">${esc(d.customer_group)}</span>
            <span>${esc(d.code)}</span>
            <span>${esc(d.name||'-')}</span>
            <span class="badge ${stClass}">${esc(d.status)}</span>
          </div>
          <div class="item-meta">
            ${esc(d.carrier||'-')} ${d.trip?`· คัน ${esc(d.trip)}`:''} ${d.round?`· ${esc(d.round)}`:''} ${d.box_id?`· กล่อง ${esc(d.box_id)}`:''} · ${esc(String(d.qty||1))} ชิ้น
            ${d.note?`<br>หมายเหตุ: ${esc(d.note)}`:''}
          </div>
        </div>
        <div class="item-actions">
          <button class="btn btn-sm" data-act="edit" data-id="${esc(d.id)}">แก้ไข</button>
          <button class="btn btn-sm btn-danger" data-act="del" data-id="${esc(d.id)}">ลบ</button>
        </div>
      </div>`;
    }).join('');
  }

  function getLabelItems(){
    // เว้นวันที่ว่าง = ไม่จำกัดวัน (เห็นของในโกดังทั้งหมด)
    let start = $('labelDate').value, end = $('labelDateTo').value;
    if (start && end && start > end) [start, end] = [end, start];
    const group = state.labelGroup;
    const trip = $('labelTrip').value || 'ALL';
    const round = $('labelRound').value || 'ALL';
    const carrier = $('labelCarrier').value || 'ALL';
    return state.deliveries.filter(d=>{
      if ((start && d.delivery_date < start) || (end && d.delivery_date > end)) return false;
      if (!$('labelShowShipped').checked && d.status === 'ส่งแล้ว') return false; // ส่งออกแล้วซ่อนไว้ เว้นแต่ติ๊กให้แสดง
      if (group !== 'ALL' && d.customer_group !== group) return false;
      if (trip !== 'ALL' && d.trip !== trip) return false;
      if (round !== 'ALL' && d.round !== round) return false;
      if (carrier !== 'ALL' && d.carrier !== carrier) return false;
      return true;
    }).sort((a,b)=> a.delivery_date.localeCompare(b.delivery_date));
  }

  function renderLabelPick(all){
    const q = ($('labelFind').value||'').trim().toLowerCase();
    const shown = all.filter(d=>!q || `${d.code} ${d.name}`.toLowerCase().includes(q));
    $('labelPick').innerHTML = shown.map(d=>`<label><input type="checkbox" data-label-id="${esc(d.id)}" ${state.labelSkip.has(d.id)?'':'checked'}>
      <span><b>${esc(d.code||'-')}</b><small>${esc([fmtThaiDate(d.delivery_date), d.name, d.box_id, `${d.qty||1} ชิ้น`].filter(Boolean).join(' · '))}</small></span></label>`).join('')
      || '<span class="muted small">ไม่มีรายการ</span>';
  }
  function setLabelPick(on){
    getLabelItems().forEach(d=> on ? state.labelSkip.delete(d.id) : state.labelSkip.add(d.id));
    renderLabelSheet();
  }
  function renderLabelSheet(){
    const all = getLabelItems();
    renderLabelPick(all);
    const items = all.filter(d=>!state.labelSkip.has(d.id));
    $('labelSummary').textContent = `เลือก ${items.length} จาก ${all.length} รายการ`;
    const grid = $('labelGrid');
    if (all.length && !items.length){ grid.innerHTML = '<div class="empty" style="grid-column:1/-1">ยังไม่ได้เลือกรหัส ติ๊กรหัสที่ต้องการแปะด้านบน</div>'; return; }
    if (!items.length){ grid.innerHTML = '<div class="empty" style="grid-column:1/-1">ไม่มีรายการตามตัวกรอง</div>'; return; }
    const repeat = $('labelRepeatQty').checked;
    const cards = [];
    items.forEach(d=>{
      const copies = repeat ? Math.max(1, Number(d.qty)||1) : 1;
      for (let i=0;i<copies;i++){
        const sender = `${state.settings.sender_name||'ผู้ส่ง PW Cargo'} ${state.settings.sender_phone||''}`.trim();
        const addr = `${d.name||''}${d.phone?` (${d.phone})`:''}\n${d.address||''}${d.carrier?`\nขนส่ง: ${d.carrier}`:''}${d.box_id?`\nกล่อง: ${d.box_id}`:''}`;
        cards.push(`<div class="label-card">
          <div class="label-head">${esc(sender)}</div>
          <div class="label-body">
            <div class="label-code">${esc(d.code||'-')}</div>
            <div class="label-addr">${esc(addr)}</div>
          </div>
        </div>`);
      }
    });
    grid.innerHTML = cards.join('') || '<div class="empty" style="grid-column:1/-1">ไม่มีรายการ</div>';
  }
  // ของที่ออกแล้วนับตามวันส่งออก ของที่ยังอยู่โกดังนับตามวันบันทึก
  const reportDateOf = (d)=> d.status === 'ของอยู่โกดัง' ? d.delivery_date : (d.ship_date || d.delivery_date);
  const tripTitle = (d)=> d.trip === PICKUP ? PICKUP : `${d.trip || 'ยังไม่ระบุคัน'} · ${d.round || 'ยังไม่ระบุรอบ'}`;
  function tripSummary(items){
    const map = new Map();
    items.forEach(d=>{ const k = tripTitle(d), v = map.get(k) || { n:0, qty:0 }; v.n++; v.qty += Number(d.qty)||0; map.set(k, v); });
    return map;
  }
  function getReportItems(){
    const date = $('reportDate').value || todayISO();
    const group = $('reportGroup').value;
    const trip = $('reportTrip').value;
    const round = $('reportRound').value;
    const status = $('reportStatus').value;
    return state.deliveries.filter(d=>{
      if (reportDateOf(d) !== date) return false;
      if (group !== 'ALL' && d.customer_group !== group) return false;
      if (trip !== 'ALL' && d.trip !== trip) return false;
      if (round !== 'ALL' && d.round !== round) return false;
      if (status !== 'ALL' && d.status !== status) return false;
      return true;
    }).sort((a,b)=> (a.trip||'').localeCompare(b.trip||'','th') || (a.round||'').localeCompare(b.round||'','th') || (a.code||'').localeCompare(b.code||'','th'));
  }

  function renderReport(){
    const items = getReportItems();
    const date = $('reportDate').value || todayISO();
    const group = $('reportGroup').value;
    const trip = $('reportTrip').value;
    const round = $('reportRound').value;
    const parts = [`Report Delivery ประจำวันที่ ${fmtThaiDate(date)}`];
    if (group !== 'ALL') parts.push(`กลุ่ม ${group}`);
    if (trip !== 'ALL') parts.push(`คัน/เที่ยว ${trip}`);
    if (round !== 'ALL') parts.push(`รอบรถ ${round}`);
    $('reportTitle').textContent = parts.join(' | ');

    const qty = items.reduce((s,d)=>s + (Number(d.qty)||0), 0);
    const cust = new Set(items.map(d=>d.code)).size;
    const done = items.filter(d=>d.status==='ส่งแล้ว').length;
    $('stCount').textContent = String(items.length);
    $('stQty').textContent = String(qty);
    $('stCust').textContent = String(cust);
    $('stDone').textContent = String(done);

    const body = $('reportBody');
    if (!items.length){
      body.innerHTML = '<tr><td colspan="6" class="muted" style="text-align:center;padding:18px">ไม่มีข้อมูลตามเงื่อนไขที่เลือก</td></tr>';
      return;
    }
    body.innerHTML = reportRows(items).map(r=> r.group
      ? `<tr class="trip-row"><td colspan="6">${esc(r.group)}</td></tr>`
      : `<tr>
        <td data-label="รหัส" class="rcode">${esc(r.cells[0])}</td>
        <td data-label="กล่อง">${esc(r.cells[1])}</td>
        <td data-label="โทร">${esc(r.cells[2])}</td>
        <td data-label="ที่อยู่" class="raddr">${esc(r.cells[3])}</td>
        <td data-label="จำนวน">${esc(r.cells[4])}</td>
        <td data-label="หมายเหตุ">${esc(r.cells[5])}</td>
      </tr>`).join('');
  }
  // แถวของรายงาน ใช้ร่วมกันทั้งหน้าจอ พิมพ์ และ Google Sheets (แสดงหัวคัน/รอบเมื่อมีการระบุคันแล้วเท่านั้น)
  function reportRows(items){
    const groups = items.some(d=>d.trip) ? tripSummary(items) : null;
    const rows = [];
    items.forEach((d,i)=>{
      const k = tripTitle(d);
      if (groups && (i === 0 || tripTitle(items[i-1]) !== k)){ const g = groups.get(k); rows.push({ group:`${k} : ${g.n} รายการ ${g.qty} ชิ้น` }); }
      rows.push({ cells: [
        d.code || '-', d.box_id || '-',
        `${d.name||'-'}${d.phone?` (${d.phone})`:''}`,
        `${d.address||'-'}${d.carrier?` (${d.carrier})`:''}`,
        `${d.qty||1}ชิ้น`, d.note || '',
      ]});
    });
    return rows;
  }
  // ส่งให้ Apps Script สร้างแท็บให้เลย (apps-script/report.gs)
  async function sendReportToSheet(title, head, rows){
    const btn = $('btnSheetReport'), hint = $('sheetHint');
    const win = window.open('', '_blank'); // เปิดทันทีตอนกด กันเบราว์เซอร์บล็อก
    if (win) win.opener = null;
    btn.disabled = true; hint.hidden = false; hint.textContent = 'กำลังสร้างชีท…';
    try{
      const { data } = await state.sb.auth.getSession();
      const res = await fetch(state.settings.sheet_report_url, {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ token: data.session?.access_token, date: $('reportDate').value || todayISO(), title, head, rows }),
      });
      const out = await res.json();
      if (!/^https:\/\/docs\.google\.com\//.test(out.url || '')) throw new Error(out.error || 'สคริปต์ตอบกลับไม่ถูกต้อง');
      hint.innerHTML = `สร้างแท็บ ${esc(out.name)} แล้ว · <a href="${esc(out.url)}" target="_blank" rel="noopener">เปิดดู</a>`;
      if (win) win.location.href = out.url;
    }catch(e){
      win?.close();
      hint.textContent = 'สร้างชีทไม่สำเร็จ: ' + (e.message||e);
    }finally{ btn.disabled = false; }
  }
  // ยังไม่ได้ติดตั้งสคริปต์: คัดลอกเป็นตารางแล้วเปิดชีทใหม่ให้วาง
  async function reportToSheet(){
    const items = getReportItems();
    if (!items.length){ toast('ไม่มีรายการให้สร้างชีท'); return; }
    const title = $('reportTitle').textContent;
    const head = ['รหัสลูกค้า','ID กล่อง','โทร','ที่อยู่ (ขนส่ง)','จำนวน','หมายเหตุ'];
    const rows = reportRows(items);
    if (state.settings.sheet_report_url && state.sb){ await sendReportToSheet(title, head, rows); return; }
    const safe = (v)=> String(v).replace(/[\t\r\n]+/g,' ').replace(/^(?=[=+])/, "'"); // กันข้อมูลกลายเป็นสูตร
    const td = (v, extra='')=> `<td ${extra} style="border:1px solid #000;text-align:center;vertical-align:middle">${esc(safe(v))}</td>`;
    const html = `<table style="border-collapse:collapse"><colgroup><col width="110"><col width="100"><col width="190"><col width="380"><col width="70"><col width="140"></colgroup>`
      + `<tr>${td(title,'colspan="6"')}</tr><tr>${head.map(h=>td(h)).join('')}</tr>`
      + rows.map(r=> r.group ? `<tr>${td(r.group,'colspan="6"')}</tr>` : `<tr>${r.cells.map(c=>td(c)).join('')}</tr>`).join('') + '</table>';
    const text = [title, head.join('\t'), ...rows.map(r=> r.group ? safe(r.group) : r.cells.map(safe).join('\t'))].join('\n');
    try{
      if (window.ClipboardItem && navigator.clipboard.write){
        await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html],{type:'text/html'}), 'text/plain': new Blob([text],{type:'text/plain'}) })]);
      } else {
        await navigator.clipboard.writeText(text);
      }
    }catch(e){ toast('คัดลอกไม่สำเร็จ ลองกดปุ่มอีกครั้ง', 4000); return; }
    $('sheetHint').hidden = false;
    $('sheetHint').innerHTML = 'คัดลอกตารางแล้ว ในชีทใหม่ให้กดที่ช่อง A1 แล้ววาง (Ctrl+V หรือกดค้างแล้วเลือก "วาง") · <a href="https://sheets.new" target="_blank" rel="noopener">เปิดชีทใหม่</a>';
    window.open('https://sheets.new', '_blank', 'noopener');
  }

  function renderCustomerDir(){
    const q = ($('custDirSearch').value||'').trim().toLowerCase();
    const g = $('custDirGroup').value;
    const items = state.customers.filter(c=>{
      if (g !== 'ALL' && (c.customer_group||groupOf(c.code)) !== g) return false;
      if (q){
        const hay = [c.code,c.name,c.phone,c.address,c.carrier,c.note].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    $('custDirCount').textContent = `${items.length} ราย`;
    const body = $('custDirBody');
    if (!items.length){
      body.innerHTML = '<tr><td colspan="6" class="muted" style="text-align:center;padding:18px">ไม่พบลูกค้า</td></tr>';
      return;
    }
    body.innerHTML = items.slice(0,500).map(c=>{
      const gg = c.customer_group||groupOf(c.code);
      const gClass = gg==='PW'?'b-pw':gg==='KD'?'b-kd':gg==='GN'?'b-gn':'b-other';
      return `<tr>
        <td class="mono"><span class="badge ${gClass}">${esc(gg)}</span> ${esc(c.code)}</td>
        <td>${esc(c.name||'-')}</td>
        <td data-label="โทร" class="mono">${esc(c.phone||'-')}</td>
        <td data-label="ที่อยู่">${esc(c.address||'-')}</td>
        <td data-label="ขนส่ง">${esc(c.carrier||'-')}</td>
        <td class="t-right"><button class="btn btn-sm" data-cact="edit" data-code="${esc(c.code)}">แก้ไข</button></td>
      </tr>`;
    }).join('');
  }

  // ---------- โกดัง ----------
  function getStockItems(){
    const q = ($('stockSearch').value||'').trim().toLowerCase();
    const g = $('stockGroup').value, carrier = $('stockCarrier').value, trip = $('stockTrip').value, round = $('stockRound').value;
    const { key, dir } = state.stockSort;
    return state.deliveries.filter(d=>{
      if (d.status === 'ส่งแล้ว') return false;
      if (state.stockStatus !== 'ALL' && d.status !== state.stockStatus) return false;
      if (g !== 'ALL' && d.customer_group !== g) return false;
      if (carrier && carrier !== 'ALL' && d.carrier !== carrier) return false;
      if (trip && trip !== 'ALL' && d.trip !== trip) return false;
      if (round && round !== 'ALL' && d.round !== round) return false;
      return !q || [d.code,d.name,d.phone,d.box_id,d.product_code,d.carrier,d.trip,d.round,d.note].join(' ').toLowerCase().includes(q);
    }).sort((a,b)=> dir * (key === 'qty' ? a.qty-b.qty : String(a[key]).localeCompare(String(b[key]),'th')) || a.code.localeCompare(b.code,'th'));
  }
  function renderStock(){
    const items = getStockItems();
    // เลือกค้างได้เฉพาะรายการที่มองเห็นอยู่ กันส่งของที่ถูกกรองซ่อน
    state.stockSel = new Set(items.filter(d=>state.stockSel.has(d.id)).map(d=>d.id));
    const open = state.deliveries.filter(d=>d.status !== 'ส่งแล้ว');
    document.querySelectorAll('#stockTabs [data-status]').forEach(b=>{
      const st = b.dataset.status;
      b.setAttribute('aria-pressed', String(st === state.stockStatus));
      b.querySelector('b').textContent = st === 'ALL' ? open.length : open.filter(d=>d.status === st).length;
    });
    document.querySelectorAll('#panel-stock [data-sort]').forEach(b=>{
      const on = b.dataset.sort === state.stockSort.key;
      b.closest('th').setAttribute('aria-sort', on ? (state.stockSort.dir>0?'ascending':'descending') : 'none');
    });
    $('stockBody').innerHTML = items.map(d=>{
      const days = Math.round((Date.parse(todayISO()) - Date.parse(d.delivery_date)) / 86400000);
      const trip = [d.trip, d.round].filter(Boolean).join(' · ');
      const on = state.stockSel.has(d.id);
      return `<tr class="${on?'on':''}">
        <td class="c"><label><input type="checkbox" data-pick="${esc(d.id)}" aria-label="เลือก ${esc(d.code)}" ${on?'checked':''}></label></td>
        <td class="code">${esc(d.code)}<span class="st ${d.status==='กำลังส่ง'?'ship':''}">${esc(d.status)}</span></td>
        <td>${esc(d.name||'-')}<small class="narrow">${esc([d.carrier, trip, d.box_id, fmtThaiDate(d.delivery_date)].filter(Boolean).join(' · '))}</small>${d.note?`<small>${esc(d.note)}</small>`:''}</td>
        <td class="wide">${esc(d.box_id||'-')}</td>
        <td class="wide">${esc(d.carrier||'-')}</td>
        <td class="wide">${esc(trip||'-')}</td>
        <td class="wide">${esc(fmtThaiDate(d.delivery_date))}${days>0?`<small>ค้าง ${days} วัน</small>`:''}</td>
        <td class="n">${esc(String(d.qty||1))}</td>
        <td class="act"><button type="button" class="btn btn-sm" data-ship="${esc(d.id)}">${d.status==='กำลังส่ง'?'ส่งแล้ว':'ส่งออก'}</button><button type="button" class="btn btn-sm" data-edit="${esc(d.id)}">แก้ไข</button></td>
      </tr>`;
    }).join('') || '<tr><td colspan="9" class="empty">ไม่มีของค้างตามที่เลือก</td></tr>';
    $('stockTotal').textContent = `รวม ${items.length} รายการ · ${items.reduce((s,d)=>s+d.qty,0)} ชิ้น · ลูกค้า ${new Set(items.map(d=>d.code)).size} ราย`;
    $('stockAll').checked = !!items.length && items.every(d=>state.stockSel.has(d.id));
    const picked = items.filter(d=>state.stockSel.has(d.id));
    $('stockBar').hidden = !picked.length;
    $('stockPicked').textContent = `เลือก ${picked.length} รายการ`;
    $('btnBulkSend').hidden = !picked.some(d=>d.status === 'ของอยู่โกดัง');
    $('btnBulkDone').hidden = !picked.some(d=>d.status === 'กำลังส่ง');
  }
  async function refreshStock(){
    renderStock();
    if (state.mode !== 'supabase') return;
    const res = await fetchDeliveries();
    if (res.error){ toast('โหลดข้อมูลโกดังไม่สำเร็จ: ' + res.error.message); return; }
    state.deliveries = res.data.map(normalizeDelivery);
    renderStock(); renderEntryList(); renderLabelSheet();
  }

  let sendIds = [], lastSend = null, undoTimer = null;
  function openSendBox(ids){
    sendIds = ids;
    const items = state.deliveries.filter(d=>ids.includes(d.id));
    const same = (k, list)=> items.every(d=>d[k] === items[0][k]) && list.includes(items[0][k]) ? items[0][k] : '';
    const radios = (name, list, checked)=> list.map(v=>`<label><input type="radio" name="${name}" value="${esc(v)}" required ${v===checked?'checked':''}>${esc(v)}</label>`).join('');
    const ways = [...state.trips, PICKUP];
    $('sendTrips').innerHTML = radios('trip', ways, same('trip', ways));
    $('sendRounds').innerHTML = radios('round', state.rounds, same('round', state.rounds));
    syncSendRound();
    $('sendCount').textContent = items.length === 1 ? `${items[0].code} ${items[0].name}` : `${items.length} รายการ`;
    $('sendModal').classList.add('show');
    $('sendTrips').querySelector('input')?.focus();
  }
  // ลูกค้ามารับเองไม่ต้องเลือกรอบรถ
  function syncSendRound(){
    const pickup = new FormData($('sendForm')).get('trip') === PICKUP;
    $('sendRoundSet').hidden = pickup;
    $('sendRoundSet').disabled = pickup;
  }
  const closeSendBox = ()=> $('sendModal').classList.remove('show');
  async function handleSend(e){
    e.preventDefault();
    const f = new FormData(e.target), trip = f.get('trip'), round = f.get('round') || '';
    const ids = sendIds;
    const before = state.deliveries.filter(d=>ids.includes(d.id)).map(d=>({ id:d.id, status:d.status, trip:d.trip, round:d.round, ship_date:d.ship_date }));
    const btn = $('btnConfirmSend'); btn.disabled = true;
    try{
      await patchDeliveries(ids, { status:'กำลังส่ง', trip, round, ship_date: todayISO() });
      state.stockSel.clear(); closeSendBox(); renderAll();
      lastSend = before;
      $('undoText').textContent = `ส่งออก ${ids.length} รายการ ${trip} ${round}`;
      $('stockUndo').hidden = false;
      clearTimeout(undoTimer); undoTimer = setTimeout(()=>{ $('stockUndo').hidden = true; }, 10000);
    }catch(err){ toast('ส่งออกไม่สำเร็จ: ' + (err.message||err), 4000); }
    finally{ btn.disabled = false; }
  }
  async function undoSend(){
    if (!lastSend) return;
    const rows = lastSend; lastSend = null; $('stockUndo').hidden = true;
    try{
      for (const { id, ...prev } of rows) await patchDeliveries([id], prev);
      toast('เลิกทำแล้ว');
    }catch(err){ toast('เลิกทำไม่สำเร็จ: ' + (err.message||err), 4000); }
    renderAll();
  }
  async function markDone(ids){
    const items = state.deliveries.filter(d=>ids.includes(d.id));
    const label = items.length === 1 ? `${items[0].code} (${items[0].name})` : `${items.length} รายการ`;
    if (!confirm(`เปลี่ยน ${label} เป็น "ส่งแล้ว" ใช่ไหม? รายการจะหายจากหน้าโกดัง`)) return;
    try{
      await patchDeliveries(ids, { status:'ส่งแล้ว' });
      state.stockSel.clear(); renderAll(); toast('เปลี่ยนสถานะเป็น ส่งแล้ว');
    }catch(err){ toast('อัปเดตไม่สำเร็จ: ' + (err.message||err)); }
  }
  function handleStockClick(e){
    const edit = e.target.closest('[data-edit]');
    if (edit){
      const found = state.deliveries.find(d=>d.id===edit.dataset.edit);
      if (!found) return;
      returnToStock = { date: $('entryDate').value };
      document.querySelector('.nav-btn[data-tab="entry"]').click();
      startEdit(found);
      return;
    }
    const btn = e.target.closest('[data-ship]');
    if (!btn) return;
    const item = state.deliveries.find(d=>d.id===btn.dataset.ship);
    if (!item) return;
    if (item.status === 'กำลังส่ง') markDone([item.id]); else openSendBox([item.id]);
  }
  const pickedBy = (status)=> getStockItems().filter(d=>state.stockSel.has(d.id) && d.status === status).map(d=>d.id);
  function bindStock(){
    $('stockSearch').addEventListener('input', renderStock);
    ['stockGroup','stockCarrier','stockTrip','stockRound'].forEach(id=> $(id).addEventListener('change', renderStock));
    $('stockBody').addEventListener('click', handleStockClick);
    $('stockBody').addEventListener('change', (e)=>{
      const id = e.target.dataset.pick;
      if (!id) return;
      if (e.target.checked) state.stockSel.add(id); else state.stockSel.delete(id);
      renderStock();
      $('stockBody').querySelector(`[data-pick="${CSS.escape(id)}"]`)?.focus();
    });
    $('stockAll').addEventListener('change', ()=>{
      const on = $('stockAll').checked;
      getStockItems().forEach(d=> on ? state.stockSel.add(d.id) : state.stockSel.delete(d.id));
      renderStock();
    });
    document.querySelectorAll('#stockTabs [data-status]').forEach(b=> b.addEventListener('click', ()=>{ state.stockStatus = b.dataset.status; renderStock(); }));
    document.querySelectorAll('#panel-stock [data-sort]').forEach(b=> b.addEventListener('click', ()=>{
      const s = state.stockSort, key = b.dataset.sort;
      state.stockSort = { key, dir: s.key === key ? -s.dir : 1 };
      renderStock();
    }));
    $('btnBulkSend').addEventListener('click', ()=>openSendBox(pickedBy('ของอยู่โกดัง')));
    $('btnBulkDone').addEventListener('click', ()=>markDone(pickedBy('กำลังส่ง')));
    $('btnBulkClear').addEventListener('click', ()=>{ state.stockSel.clear(); renderStock(); });
    $('sendForm').addEventListener('submit', handleSend);
    $('sendForm').addEventListener('change', syncSendRound);
    $('btnCancelSend').addEventListener('click', closeSendBox);
    $('sendModal').addEventListener('click', (e)=>{ if (e.target === $('sendModal')) closeSendBox(); });
    $('sendModal').addEventListener('keydown', (e)=>{ if (e.key === 'Escape') closeSendBox(); });
    $('btnUndoSend').addEventListener('click', undoSend);
  }

  // ---------- ประวัติส่งแล้ว ----------
  // ดึงจากฐานข้อมูลตามช่วงวันส่ง (ไม่จำกัดแค่ 1000 รายการล่าสุด) รายการเก่าที่ไม่มีวันส่ง ใช้วันที่บันทึก
  let histSeq = 0;
  const sentDate = (d)=> d.ship_date || d.delivery_date;
  async function loadHistory(){
    const from = $('histFrom').value, to = $('histTo').value, seq = ++histSeq;
    const inRange = (d)=> d.status === 'ส่งแล้ว' && (!from || sentDate(d) >= from) && (!to || sentDate(d) <= to);
    if (state.mode !== 'supabase'){ state.history = state.deliveries.filter(inRange); renderHistory(); return; }
    $('histTotal').textContent = 'กำลังโหลด…';
    const rows = [];
    for (let start=0; ; start+=1000){
      let query = state.sb.from('deliveries').select('*').eq('status','ส่งแล้ว');
      if (state.hasShipColumn){
        const range = (col)=> [from && `${col}.gte.${from}`, to && `${col}.lte.${to}`].filter(Boolean);
        if (from || to) query = query.or(`and(${range('ship_date').join(',')}),and(${['ship_date.is.null', ...range('delivery_date')].join(',')})`);
      } else {
        if (from) query = query.gte('delivery_date', from);
        if (to) query = query.lte('delivery_date', to);
      }
      const res = await query.order('id').range(start, start+999);
      if (seq !== histSeq) return;
      if (res.error){ state.history = []; renderHistory(); $('histTotal').textContent = 'โหลดประวัติไม่สำเร็จ: ' + res.error.message; return; }
      rows.push(...res.data);
      if (res.data.length < 1000) break;
    }
    state.history = rows.map(normalizeDelivery).filter(inRange);
    renderHistory();
  }
  function renderHistory(){
    const q = ($('histSearch').value||'').trim().toLowerCase(), trip = $('histTrip').value;
    const items = state.history.filter(d=>{
      if (trip && trip !== 'ALL' && d.trip !== trip) return false;
      return !q || [d.code,d.name,d.phone,d.box_id,d.carrier,d.note].join(' ').toLowerCase().includes(q);
    }).sort((a,b)=> sentDate(b).localeCompare(sentDate(a)) || a.code.localeCompare(b.code,'th'));
    $('histBody').innerHTML = items.slice(0,500).map(d=>{
      const tripText = [d.trip, d.round].filter(Boolean).join(' · ');
      return `<tr>
        <td class="date">${esc(fmtThaiDate(sentDate(d)))}</td>
        <td class="code">${esc(d.code)}</td>
        <td>${esc(d.name||'-')}<small class="narrow">${esc([d.carrier, tripText, d.box_id].filter(Boolean).join(' · '))}</small>${d.note?`<small>${esc(d.note)}</small>`:''}</td>
        <td class="wide">${esc(d.box_id||'-')}</td>
        <td class="wide">${esc(d.carrier||'-')}</td>
        <td class="wide">${esc(tripText||'-')}</td>
        <td class="n">${esc(String(d.qty||1))}</td>
        <td class="act"><button type="button" class="btn btn-sm" data-back="${esc(d.id)}">ดึงกลับ</button></td>
      </tr>`;
    }).join('') || '<tr><td colspan="8" class="empty">ไม่มีของที่ส่งแล้วในช่วงนี้</td></tr>';
    $('histTotal').textContent = `รวม ${items.length} รายการ · ${items.reduce((n,d)=>n+d.qty,0)} ชิ้น` + (items.length>500 ? ' (แสดง 500 รายการแรก เลือกช่วงวันให้แคบลง)' : '');
  }
  async function handleHistoryClick(e){
    const btn = e.target.closest('[data-back]');
    if (!btn) return;
    const item = state.history.find(d=>d.id===btn.dataset.back);
    if (!item || !confirm(`ดึง ${item.code} (${item.name}) กลับเป็น "กำลังส่ง" ใช่ไหม?`)) return;
    try{
      await patchDeliveries([item.id], { status:'กำลังส่ง' });
      if (state.mode === 'supabase') await refreshStock();
      renderAll(); await loadHistory(); toast('ดึงกลับแล้ว ดูได้ที่หน้าโกดัง');
    }catch(err){ toast('ดึงกลับไม่สำเร็จ: ' + (err.message||err), 4000); }
  }

  // ---------- form actions ----------
  function clearDeliveryForm(){
    state.editingDeliveryId = null;
    $('editingId').value = '';
    $('custSearch').value = '';
    $('custSearchResults').style.display = 'none';
    $('deliveryForm').reset();
    $('entryDate').value = $('entryDate').value || todayISO();
    $('fGroup').value = 'PW';
    $('fQty').value = 1;
    $('fStatus').value = 'ของอยู่โกดัง';
    $('fCarrierGroup').value = 'ขนส่ง';
    $('btnSaveDelivery').textContent = 'บันทึกรายการ';
    $('btnCancelEdit').style.display = 'none';
    $('saveHint').textContent = '';
  }

  function fillFormFromCustomer(c){
    $('fCode').value = c.code || '';
    $('fGroup').value = c.customer_group || groupOf(c.code);
    $('fName').value = c.name || '';
    $('fPhone').value = c.phone || '';
    $('fAddress').value = c.address || '';
    $('fCarrier').value = c.carrier || '';
    $('fCarrierGroup').value = carrierGroupOf(c.carrier);
    if (c.note && !$('fNote').value) $('fNote').value = c.note;
  }

  function openCustomerModal(code){
    state.editingCustomerCode = code || null;
    $('custForm').reset();
    $('btnDeleteCustomer').style.display = code ? 'inline-flex' : 'none';
    $('custModalTitle').textContent = code ? 'แก้ไขข้อมูลลูกค้า' : 'เพิ่มลูกค้า';
    if (code){
      const c = state.customers.find(x=>x.code===code);
      if (c){
        $('cCode').value = c.code; $('cName').value = c.name; $('cPhone').value = c.phone;
        $('cCarrier').value = c.carrier; $('cAddress').value = c.address;
        $('cMap').value = c.map_url||''; $('cNote').value = c.note||'';
      }
    }
    $('custModal').classList.add('show');
  }
  function closeCustomerModal(){ $('custModal').classList.remove('show'); }

  async function handleSaveDelivery(e){
    e.preventDefault();
    const btn = $('btnSaveDelivery');
    btn.disabled = true;
    try{
      // ช่องสถานะ/รหัสสินค้าถูกซ่อน: รายการเดิมคงค่าปัจจุบันไว้ รายการใหม่เริ่มที่ของอยู่โกดัง
      if (!state.editingDeliveryId) returnToStock = null;
      const current = state.deliveries.find(d=>d.id===state.editingDeliveryId);
      const base = {
        delivery_date: $('entryDate').value || todayISO(),
        customer_group: $('fGroup').value,
        code: $('fCode').value.trim().toUpperCase(),
        name: $('fName').value.trim(),
        phone: $('fPhone').value.trim(),
        address: $('fAddress').value.trim(),
        carrier: $('fCarrier').value.trim(),
        carrier_group: $('fCarrierGroup').value || carrierGroupOf($('fCarrier').value),
        qty: Math.max(1, Number($('fQty').value)||1),
        note: $('fNote').value.trim(),
        status: current?.status || 'ของอยู่โกดัง',
        trip: current?.trip || '',
        round: current?.round || '',
        product_code: current?.product_code || '',
        created_by: '',
      };
      if (!base.code || !base.name || !base.address) { toast('กรอกรหัสลูกค้า ชื่อ และที่อยู่ให้ครบ'); return; }

      // แยกกล่องหลาย ID
      const boxRaw = $('fBoxId').value || '';
      const boxIds = boxRaw.split(/[\n,;]+/).map(s=>s.trim()).filter(Boolean);
      const finalBoxIds = boxIds.length ? boxIds : [''];

      if (state.editingDeliveryId){
        await updateDelivery(state.editingDeliveryId, { ...base, box_id: finalBoxIds.join(', ') });
        toast('แก้ไขรายการแล้ว');
      } else {
        for (const boxId of finalBoxIds){
          await addDelivery({ ...base, box_id: boxId });
        }
        toast(finalBoxIds.length>1 ? `บันทึก ${finalBoxIds.length} รายการ (แยกตามกล่อง) แล้ว` : 'บันทึกรายการแล้ว');
      }

      // อัปเดต/สร้างลูกค้าในฐานข้อมูลกลางอัตโนมัติ (ช่วยให้ครั้งหน้าค้นเจอ)
      const existing = state.customers.find(c=>c.code.toLowerCase()===base.code.toLowerCase());
      if (!existing){
        await upsertCustomer({ code: base.code, name: base.name, phone: base.phone, address: base.address, carrier: base.carrier, note: '', map_url: '' });
      } else {
        // อัปเดตข้อมูลที่ว่าง/เปลี่ยน
        await upsertCustomer({ ...existing, name: base.name||existing.name, phone: base.phone||existing.phone, address: base.address||existing.address, carrier: base.carrier||existing.carrier });
      }

      const keepDate = $('entryDate').value;
      clearDeliveryForm();
      $('entryDate').value = keepDate;
      goBackToStock();
      renderAll();
    }catch(err){
      console.error(err);
      toast('บันทึกไม่สำเร็จ: ' + (err.message||err), 4000);
    }finally{
      btn.disabled = false;
    }
  }

  let returnToStock = null; // ตั้งค่าเมื่อกดแก้ไขจากหน้าโกดัง บันทึก/ยกเลิกแล้วกลับไปที่เดิม
  function startEdit(item){
    const id = item.id;
    state.editingDeliveryId = id;
    $('editingId').value = id;
    $('entryDate').value = item.delivery_date;
    $('fCode').value = item.code;
    $('fGroup').value = item.customer_group || groupOf(item.code);
    $('fName').value = item.name;
    $('fPhone').value = item.phone;
    $('fAddress').value = item.address;
    $('fCarrier').value = item.carrier;
    $('fCarrierGroup').value = item.carrier_group || carrierGroupOf(item.carrier);
    $('fTrip').value = item.trip || '';
    $('fRound').value = item.round || '';
    $('fBoxId').value = item.box_id || '';
    $('fQty').value = item.qty || 1;
    $('fProductCode').value = item.product_code || '';
    $('fStatus').value = item.status || 'ของอยู่โกดัง';
    $('fNote').value = item.note || '';
    $('btnSaveDelivery').textContent = 'บันทึกการแก้ไข';
    $('btnCancelEdit').style.display = 'inline-flex';
    $('saveHint').textContent = `กำลังแก้ไขรายการ ${item.code}`;
    window.scrollTo({top:0, behavior:'smooth'});
  }
  function goBackToStock(){
    if (!returnToStock) return;
    $('entryDate').value = returnToStock.date;
    returnToStock = null;
    renderEntryList();
    document.querySelector('.nav-btn[data-tab="stock"]').click();
  }
  async function handleEntryListClick(e){
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.getAttribute('data-id');
    const act = btn.getAttribute('data-act');
    const item = state.deliveries.find(d=>d.id===id);
    if (!item) return;
    if (act === 'del'){
      if (id === state.editingDeliveryId) returnToStock = null;
      if (!confirm(`ลบรายการ ${item.code} (${item.name}) ใช่ไหม?`)) return;
      try{ await deleteDelivery(id); renderAll(); toast('ลบรายการแล้ว'); }catch(err){ toast('ลบไม่สำเร็จ: '+err.message); }
      return;
    }
    if (act === 'edit'){ returnToStock = null; startEdit(item); return; }
    if (act === 'status'){
      const order = ['ของอยู่โกดัง','กำลังส่ง','ส่งแล้ว'];
      const next = order[(order.indexOf(item.status)+1) % order.length];
      try{ await updateDelivery(id,{status:next}); renderAll(); }catch(err){ toast('อัปเดตสถานะไม่สำเร็จ: '+err.message); }
    }
  }

  // ---------- customer search ----------
  function handleCustSearch(){
    const q = ($('custSearch').value||'').trim().toLowerCase();
    const box = $('custSearchResults');
    if (!q){ box.style.display='none'; box.innerHTML=''; return; }
    const matches = state.customers.filter(c=>{
      const hay = [c.code,c.name,c.phone,c.address].join(' ').toLowerCase();
      return hay.includes(q);
    }).slice(0,20);
    if (!matches.length){ box.style.display='block'; box.innerHTML = '<div class="empty" style="padding:12px">ไม่พบลูกค้า — กด "ลูกค้า" เพื่อเพิ่มใหม่ได้</div>'; return; }
    box.style.display='block';
    box.innerHTML = matches.map(c=>`
      <div class="item" style="cursor:pointer" data-pickcust="${esc(c.code)}">
        <div class="item-main">
          <div class="item-title"><span class="badge ${c.customer_group==='PW'?'b-pw':c.customer_group==='KD'?'b-kd':c.customer_group==='GN'?'b-gn':'b-other'}">${esc(c.customer_group||groupOf(c.code))}</span> ${esc(c.code)} ${esc(c.name)}</div>
          <div class="item-meta">${esc(c.phone||'-')} · ${esc(c.carrier||'-')}</div>
        </div>
      </div>`).join('');
  }

  // ---------- import ----------
  function parseDelimited(text){
    // รองรับ tab / comma / semicolon
    const lines = String(text||'').replace(/\r\n/g,'\n').replace(/\r/g,'\n').split('\n').filter(l=>l.trim().length);
    if (!lines.length) return {headers:[], rows:[]};
    const delim = lines[0].includes('\t') ? '\t' : (lines[0].includes(';') ? ';' : ',');
    // basic CSV parser
    const parseLine = (line) => {
      const out=[]; let cur=''; let inQ=false;
      for (let i=0;i<line.length;i++){
        const ch=line[i];
        if (inQ){
          if (ch==='"' && line[i+1]==='"'){ cur+='"'; i++; }
          else if (ch==='"'){ inQ=false; }
          else cur+=ch;
        } else {
          if (ch==='"') inQ=true;
          else if (ch===delim){ out.push(cur); cur=''; }
          else cur+=ch;
        }
      }
      out.push(cur);
      return out.map(s=>s.trim());
    };
    const headers = parseLine(lines[0]);
    const rows = lines.slice(1).map(parseLine);
    return {headers, rows};
  }

  function mapCustomerRows(headers, rows){
    const h = headers.map(x=>String(x||'').trim().toLowerCase());
    const find = (...names) => h.findIndex(x=>names.some(n=>x===n || x.includes(n)));
    const iCode = find('รหัสลูกค้า','code');
    const iName = find('ชื่อลูกค้า','ชื่อ','name');
    const iPhone = find('เบอร์โทร','เบอรโทร','โทร','phone');
    const iAddr = find('ที่อยู่จัดส่ง','ที่อยู่','address');
    const iCarrier = find('ขนส่งที่เลือกใช้','ขนส่ง','carrier');
    const iNote = find('หมายเหตุ','note');
    const iMap = find('map','แผนที่');
    const out = [];
    for (const r of rows){
      const code = String(r[iCode]||'').trim();
      const name = String(r[iName]||'').trim();
      if (!code && !name) continue;
      out.push(normalizeCustomer({
        code, name,
        phone: String(r[iPhone]||'').trim(),
        address: String(r[iAddr]||'').trim(),
        carrier: String(r[iCarrier]||'').trim(),
        note: String(r[iNote]||'').trim(),
        map_url: String(r[iMap]||'').trim(),
      }));
    }
    return out;
  }

  async function importCustomers(rows){
    if (!rows.length){ toast('ไม่พบข้อมูลลูกค้าที่นำเข้าได้'); return 0; }
    // รวมรหัสซ้ำก่อนส่ง (ฐานข้อมูลไม่รับรหัสซ้ำในชุดเดียวกัน) ช่องว่างเติมจากแถวถัดไป
    const byCode = new Map();
    for (const r of rows){
      if (!r.code) continue;
      const first = byCode.get(r.code);
      if (!first) byCode.set(r.code, { ...r });
      else Object.keys(r).forEach(k=>{ if (!first[k]) first[k] = r[k]; });
    }
    rows = [...byCode.values()];
    let ok=0;
    // upsert in chunks for supabase
    if (state.mode === 'supabase'){
      const chunkSize = 200;
      for (let i=0;i<rows.length;i+=chunkSize){
        const chunk = rows.slice(i,i+chunkSize).map(c=>({
          code:c.code, name:c.name, phone:c.phone, address:c.address,
          carrier:c.carrier, note:c.note, map_url:c.map_url, updated_at:new Date().toISOString()
        })).filter(c=>c.code);
        if (!chunk.length) continue;
        const { error } = await state.sb.from('customers').upsert(chunk, {onConflict:'code'});
        if (error) throw error;
        ok += chunk.length;
      }
      await loadAll();
    } else {
      for (const c of rows){ if(!c.code) continue; await upsertCustomer(c); ok++; }
      renderAll();
    }
    return ok;
  }

  function getSheetSources() {
    return {
      sheet1: { key:'sheet1', id: CFG.SHEET_CUSTOMERS_ID || '1XiGoycI3JY7M_95xuD2kCNprbWbGtxWRRCedpCsFZcg', name: 'ชีตหลัก รหัสลูกค้า PW CARGO', sheetName: 'ข้อมูลลูกค้า' },
      sheet3: { key:'sheet3', id: CFG.SHEET_3_ID || '1NqG0W3kmYJILG-uw4eY8EXuh88N8S-o8sH75dSNemp8', name: 'ชีตที่ 2 รหัสลูกค้า PW CARGO', sheetName: 'ข้อมูลลูกค้า' },
    };
  }

  async function fetchSheetCsv(src){
    const urls = [];
    if (src.sheetName) urls.push(`https://docs.google.com/spreadsheets/d/${src.id}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(src.sheetName)}`);
    urls.push(`https://docs.google.com/spreadsheets/d/${src.id}/export?format=csv&gid=0`);
    urls.push(`https://docs.google.com/spreadsheets/d/${src.id}/gviz/tq?tqx=out:csv`);
    let lastErr = null;
    for (const url of urls){
      try{
        const res = await fetch(url);
        if (!res.ok) { lastErr = new Error('HTTP '+res.status); continue; }
        const text = await res.text();
        if (!text || /^<!doctype html/i.test(text.trim()) || /<html/i.test(text.slice(0,200))){
          lastErr = new Error('ชีตไม่ได้เปิดสิทธิ์อ่านสาธารณะ'); continue;
        }
        const {headers} = parseDelimited(text);
        const h = headers.map(x=>String(x||'').trim().toLowerCase());
        const hasCode = h.some(x=>x.includes('รหัสลูกค้า') || x==='code');
        const hasName = h.some(x=>x.includes('ชื่อลูกค้า') || x.includes('ชื่อ') || x==='name');
        if (hasCode && hasName) return text;
        lastErr = new Error('รูปแบบชีตไม่ตรง (ไม่พบหัวตาราง รหัสลูกค้า / ชื่อลูกค้า)');
      }catch(e){ lastErr = e; }
    }
    throw lastErr || new Error('ดึง CSV ไม่ได้');
  }

  async function importFromSheet(source, opts){
    const options = opts || {};
    const silent = !!options.silent;
    const btn = $('btnImportCustomers');
    const sourceSel = $('importSheetSource');
    const picked = source || (sourceSel ? sourceSel.value : 'sheet1');
    const sources = getSheetSources();
    const src = sources[picked] || sources.sheet1;
    if (btn) btn.disabled = true;
    if (!silent) $('importLog').textContent = `กำลังดึงข้อมูลจาก Google Sheet: ${src.name}...`;
    try{
      const text = await fetchSheetCsv(src);
      const {headers, rows} = parseDelimited(text);
      const mapped = mapCustomerRows(headers, rows);
      const n = await importCustomers(mapped);
      if (!silent) {
        $('importLog').textContent = `นำเข้าสำเร็จ ${n} ราย จาก "${src.name}"`;
        toast(`ดึงข้อมูล ${n} รายแล้ว`);
      }
      return { ok:true, count:n, name:src.name };
    }catch(err){
      console.error(err);
      if (!silent) {
        $('importLog').textContent = 'ดึงข้อมูลไม่สำเร็จ: ' + (err.message||err) + ' — ตรวจสอบว่าชีตเปิดสิทธิ์ Anyone with the link / Viewer และมีหัวตาราง รหัสลูกค้า, ชื่อลูกค้า';
        toast('ดึงข้อมูลจากชีตไม่สำเร็จ (ตรวจสิทธิ์การแชร์)', 4000);
      }
      return { ok:false, error: err.message||String(err), name:src.name };
    }finally{ if (btn) btn.disabled=false; }
  }
  const importFromSheet1 = () => importFromSheet('sheet1');

  async function autoSyncSheets(opts){
    const options = opts || {};
    const silent = options.silent !== false;
    const keys = Array.isArray(CFG.AUTO_SYNC_SHEETS) ? CFG.AUTO_SYNC_SHEETS.filter(Boolean) : [];
    if (!keys.length) return { ok:true, skipped:true };
    if (state.syncingSheets) return { ok:true, skipped:true, busy:true };
    state.syncingSheets = true;
    const log = $('importLog');
    if (log && !silent) log.textContent = 'กำลังซิงก์ข้อมูลจาก Google Sheets อัตโนมัติ...';
    const results = [];
    try{
      for (const key of keys){
        results.push(await importFromSheet(key, { silent:true }));
      }
      const ok = results.filter(r=>r && r.ok);
      const fail = results.filter(r=>r && !r.ok);
      const total = ok.reduce((sum,r)=>sum+(Number(r.count)||0), 0);
      const t = new Date();
      const time = t.toLocaleTimeString('th-TH', {hour:'2-digit', minute:'2-digit'});
      if (log){
        if (fail.length && !ok.length) {
          log.textContent = `ซิงก์อัตโนมัติ ${time} ไม่สำเร็จ (${fail.map(f=>f.name).join(', ')})`;
        } else if (fail.length) {
          log.textContent = `ซิงก์อัตโนมัติ ${time} อัปเดต ${total} ราย, แต่บางชีตไม่สำเร็จ (${fail.map(f=>f.name).join(', ')})`;
        } else {
          log.textContent = `ซิงก์อัตโนมัติ ${time} อัปเดต/ตรวจสอบ ${total} ราย จาก ${ok.length} ชีต`;
        }
      }
      return { ok: fail.length===0, total, okCount: ok.length, failCount: fail.length };
    } finally {
      state.syncingSheets = false;
    }
  }

  function startAutoSync(){
    if (state.autoSyncTimer) { clearInterval(state.autoSyncTimer); state.autoSyncTimer = null; }
    const mins = Number(CFG.AUTO_SYNC_MINUTES || 0);
    const keys = Array.isArray(CFG.AUTO_SYNC_SHEETS) ? CFG.AUTO_SYNC_SHEETS.filter(Boolean) : [];
    if (!mins || !keys.length) return;
    state.autoSyncTimer = setInterval(()=>{ autoSyncSheets({silent:true}).catch(console.error); }, mins * 60 * 1000);
    const log = $('importLog');
    if (log && !log.textContent) log.textContent = `ตั้งค่าซิงก์อัตโนมัติทุก ${mins} นาที (${keys.join(', ')})`;
  }

  // ---------- print / copy ----------
  function printLabels(){
    renderLabelSheet();
    document.body.classList.remove('print-labels','print-report');
    document.body.classList.add('print-labels');
    window.print();
  }
  function printReport(){
    renderReport();
    document.body.classList.remove('print-labels','print-report');
    document.body.classList.add('print-report');
    window.print();
  }
  async function copyReport(){
    const items = getReportItems();
    const date = $('reportDate').value || todayISO();
    const group = $('reportGroup').value;
    const trip = $('reportTrip').value;
    const round = $('reportRound').value;
    const lines = [];
    lines.push(`Report Delivery ประจำวันที่ ${fmtThaiDate(date)}${group!=='ALL'?` (กลุ่ม ${group})`:''}${trip!=='ALL'?` คัน/เที่ยว ${trip}`:''}${round!=='ALL'?` รอบรถ ${round}`:''}`);
    lines.push(`รวม ${items.length} รายการ / ${items.reduce((s,d)=>s+(Number(d.qty)||0),0)} ชิ้น`);
    lines.push('');
    const groups = tripSummary(items);
    items.forEach((d,i)=>{
      const k = tripTitle(d), g = groups.get(k);
      if (i === 0 || tripTitle(items[i-1]) !== k) lines.push(`${i?'\n':''}[${k}] ${g.n} รายการ ${g.qty} ชิ้น`);
      lines.push(`${i+1}. ${d.code} ${d.name||''} | ${d.phone||''} | ${d.address||''} | ขนส่ง: ${d.carrier||'-'}${d.trip?` | คัน/เที่ยว ${d.trip}`:''}${d.round?` | ${d.round}`:''} | ${d.qty||1} ชิ้น | ${d.status}${d.box_id?` | กล่อง ${d.box_id}`:''}${d.note?` | ${d.note}`:''}`);
    });
    const text = lines.join('\n');
    try{
      await navigator.clipboard.writeText(text);
      toast('คัดลอกรายงานแล้ว');
    }catch(e){
      // fallback
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      toast('คัดลอกรายงานแล้ว');
    }
  }

  // ---------- settings / config ----------
  async function saveCfg(){
    const url = $('cfgUrl').value.trim();
    const key = $('cfgKey').value.trim();
    saveCfgLocal(url, key);
    toast('บันทึกค่าการเชื่อมต่อในเครื่องนี้แล้ว');
    initSupabase();
    await loadAll();
  }
  async function testCfg(){
    const cfg = loadCfg();
    $('cfgUrl').value = $('cfgUrl').value.trim();
    $('cfgKey').value = $('cfgKey').value.trim();
    const url = $('cfgUrl').value.trim();
    const key = $('cfgKey').value.trim();
    if (!url || !key){ toast('ใส่ URL และ anon key ก่อน'); return; }
    saveCfgLocal(url, key);
    initSupabase();
    await loadAll();
  }
  async function saveSettings(){
    state.settings.sender_name = $('setSenderName').value.trim() || 'ผู้ส่ง PW Cargo';
    state.settings.sender_phone = $('setSenderPhone').value.trim();
    try{
      await saveSettingsToDb();
      toast('บันทึกหัวใบแปะหน้าแล้ว');
      renderLabelSheet();
    }catch(err){
      toast('บันทึกตั้งค่าไม่สำเร็จ: '+(err.message||err));
    }
  }

  // ---------- login / สิทธิ์ ----------
  // สิทธิ์จริงตรวจที่ Supabase (RLS) ส่วนนี้แค่ซ่อน/แสดงหน้าจอ
  function showApp(allowed, isAdmin){
    $('adminLogin').hidden = allowed;
    document.querySelector('main.wrap').hidden = !allowed;
    document.querySelector('.nav').hidden = !allowed;
    ['settings','customers'].forEach(t=>{ document.querySelector(`.nav-btn[data-tab="${t}"]`).hidden = !isAdmin; });
    $('btnReload').hidden = !allowed;
    $('btnLogout').hidden = !(allowed && state.mode === 'supabase');
  }
  async function enterApp(){
    if (state.mode !== 'supabase'){ await loadAll(); showApp(true, true); restoreDraft(); return true; }
    const staff = await state.sb.rpc('is_staff');
    if (staff.error || staff.data !== true){ showApp(false, false); setConn('warn','ยังไม่ได้เข้าสู่ระบบ'); return false; }
    const admin = await state.sb.rpc('is_admin');
    await loadAll();
    showApp(true, admin.data === true);
    restoreDraft();
    return true;
  }
  async function adminLogin(e){
    e.preventDefault();
    const { error } = await state.sb.auth.signInWithPassword({ email: $('adminEmail').value.trim(), password: $('adminPass').value });
    if (error){ toast('เข้าสู่ระบบไม่สำเร็จ: ' + error.message, 4000); return; }
    $('adminPass').value = '';
    if (!(await enterApp())){ await state.sb.auth.signOut(); toast('บัญชีนี้ยังไม่ได้รับอนุญาต', 4000); }
  }
  async function adminLogout(){
    await state.sb.auth.signOut();
    draftReady = false;
    sessionStorage.removeItem(SS_DRAFT);
    location.reload();
  }

  // ---------- จำข้อความที่กรอกค้างและตัวกรองตอนรีเฟรช ----------
  // ใช้ sessionStorage: อยู่เฉพาะแท็บนี้ ปิดแท็บแล้วหาย
  const SS_DRAFT = 'pw_draft2';
  const DRAFT_IDS = ['custSearch','fCode','fGroup','fName','fPhone','fAddress','fCarrier','fCarrierGroup','fTrip','fRound','fBoxId','fQty','fProductCode','fStatus','fNote',
    'entryDate','entryFilterText','labelDate','labelDateTo','labelTrip','labelRound','labelCarrier','labelRepeatQty','labelShowShipped',
    'reportDate','reportGroup','reportTrip','reportRound','reportStatus','custDirSearch','custDirGroup','stockSearch','stockGroup','stockCarrier','stockTrip','stockRound','histFrom','histTo','histSearch','histTrip'];
  let draftReady = false; // ห้ามบันทึกทับก่อนคืนค่าเสร็จ

  function saveDraft(){
    if (!draftReady) return;
    const values = {};
    DRAFT_IDS.forEach(id=>{ const el = $(id); values[id] = el.type === 'checkbox' ? el.checked : el.value; });
    try{
      sessionStorage.setItem(SS_DRAFT, JSON.stringify({ values, editing: state.editingDeliveryId, entryGroup: state.entryGroup, labelGroup: state.labelGroup, labelSkip: [...state.labelSkip] }));
    }catch(e){}
  }
  function restoreDraft(){
    let d = null;
    try{ d = JSON.parse(sessionStorage.getItem(SS_DRAFT) || 'null'); }catch(e){}
    draftReady = true;
    if (!d) return;
    // ถ้ารายการที่กำลังแก้ถูกลบไปแล้ว ไม่คืนฟอร์ม (กันบันทึกเป็นรายการใหม่ซ้ำ)
    const lostEdit = d.editing && !state.deliveries.some(x=>x.id===d.editing);
    Object.entries(d.values || {}).forEach(([id,v])=>{
      const el = $(id);
      if (!el || (lostEdit && (id === 'custSearch' || /^f[A-Z]/.test(id)))) return;
      if (el.type === 'checkbox') el.checked = !!v;
      else if (el.tagName !== 'SELECT' || [...el.options].some(o=>o.value===v)) el.value = v;
    });
    if (d.editing && !lostEdit){
      state.editingDeliveryId = d.editing;
      $('editingId').value = d.editing;
      $('btnSaveDelivery').textContent = 'บันทึกการแก้ไข';
      $('btnCancelEdit').style.display = 'inline-flex';
      $('saveHint').textContent = `กำลังแก้ไขรายการ ${$('fCode').value}`;
    }
    state.labelSkip = new Set(d.labelSkip || []);
    document.querySelector(`#entryGroupChips [data-group="${d.entryGroup}"]`)?.click();
    document.querySelector(`#labelGroupChips [data-group="${d.labelGroup}"]`)?.click();
    renderEntryList(); renderLabelSheet(); renderReport(); renderStock(); renderCustomerDir();
  }

  // ---------- events ----------
  function bindEvents(){
    // tabs
    document.querySelectorAll('.nav-btn[data-tab]').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
        btn.classList.add('active');
        const tab = btn.dataset.tab;
        document.querySelectorAll('.panel').forEach(p=>p.classList.remove('active'));
        const panel = document.getElementById('panel-'+tab);
        if (panel) panel.classList.add('active');
        if (tab==='labels') { renderLabelSheet(); refreshStock(); }
        if (tab==='stock') refreshStock();
        if (tab==='report') renderReport();
        if (tab==='history') loadHistory();
        if (tab==='customers') renderCustomerDir();
        history.replaceState(null, '', '#' + tab); // จำหน้าไว้ตอนรีเฟรช
      });
    });

    $('btnReload').addEventListener('click', async ()=>{ await loadAll(); if (Array.isArray(CFG.AUTO_SYNC_SHEETS) && CFG.AUTO_SYNC_SHEETS.length){ await autoSyncSheets({silent:false}); await loadAll(); } });
    $('btnClearForm').addEventListener('click', clearDeliveryForm);
    $('btnCancelEdit').addEventListener('click', ()=>{ clearDeliveryForm(); goBackToStock(); });
    $('deliveryForm').addEventListener('submit', handleSaveDelivery);
    $('entryList').addEventListener('click', handleEntryListClick);

    // entry date/group/filter
    $('entryDate').addEventListener('change', ()=>{ renderEntryList(); });
    $('entryFilterText').addEventListener('input', renderEntryList);
    document.querySelectorAll('#entryGroupChips .chip').forEach(ch=>{
      ch.addEventListener('click', ()=>{
        document.querySelectorAll('#entryGroupChips .chip').forEach(x=>x.classList.remove('active'));
        ch.classList.add('active');
        state.entryGroup = ch.dataset.group || 'ALL';
        renderEntryList();
      });
    });

    bindStock();

    // ประวัติ
    ['histFrom','histTo'].forEach(id=> $(id).addEventListener('change', loadHistory));
    $('histSearch').addEventListener('input', renderHistory);
    $('histTrip').addEventListener('change', renderHistory);
    $('histBody').addEventListener('click', handleHistoryClick);

    // customer search
    $('custSearch').addEventListener('input', handleCustSearch);
    $('custSearch').addEventListener('focus', handleCustSearch);
    $('custSearchResults').addEventListener('click', (e)=>{
      const item = e.target.closest('[data-pickcust]');
      if (!item) return;
      const code = item.getAttribute('data-pickcust');
      const c = state.customers.find(x=>x.code===code);
      if (c){ fillFormFromCustomer(c); $('custSearchResults').style.display='none'; $('custSearch').value = `${c.code} ${c.name}`; toast('ใส่ข้อมูลลูกค้าแล้ว'); }
    });
    document.addEventListener('click', (e)=>{
      if (!e.target.closest('#custSearch') && !e.target.closest('#custSearchResults')) $('custSearchResults').style.display='none';
    });

    // code -> auto group
    $('fCode').addEventListener('blur', ()=>{ const v=$('fCode').value.trim(); if(v) $('fGroup').value = groupOf(v); });
    $('fCarrier').addEventListener('change', ()=>{ $('fCarrierGroup').value = carrierGroupOf($('fCarrier').value); });

    // labels
    document.querySelectorAll('#labelGroupChips .chip').forEach(ch=>{
      ch.addEventListener('click', ()=>{
        document.querySelectorAll('#labelGroupChips .chip').forEach(x=>x.classList.remove('active'));
        ch.classList.add('active');
        state.labelGroup = ch.dataset.group || 'ALL';
        renderLabelSheet();
      });
    });
    ['labelDate','labelDateTo','labelTrip','labelRound','labelCarrier','labelRepeatQty','labelShowShipped'].forEach(id=> $(id).addEventListener('change', renderLabelSheet));
    $('btnPrintLabels').addEventListener('click', printLabels);
    $('btnLabelAllDates').addEventListener('click', ()=>{ $('labelDate').value = ''; $('labelDateTo').value = ''; renderLabelSheet(); saveDraft(); });
    $('btnLabelAll').addEventListener('click', ()=>setLabelPick(true));
    $('btnLabelNone').addEventListener('click', ()=>setLabelPick(false));
    $('labelFind').addEventListener('input', ()=>renderLabelPick(getLabelItems()));
    $('labelPick').addEventListener('change', (e)=>{
      const id = e.target.dataset.labelId;
      if (!id) return;
      if (e.target.checked) state.labelSkip.delete(id); else state.labelSkip.add(id);
      const top = $('labelPick').scrollTop;
      renderLabelSheet();
      $('labelPick').scrollTop = top;
      $('labelPick').querySelector(`[data-label-id="${CSS.escape(id)}"]`)?.focus({preventScroll:true});
    });

    // report
    ['reportDate','reportGroup','reportTrip','reportRound','reportStatus'].forEach(id=> $(id).addEventListener('change', renderReport));
    $('btnPrintReport').addEventListener('click', printReport);
    $('btnCopyReport').addEventListener('click', copyReport);
    $('btnSheetReport').addEventListener('click', reportToSheet);

    // customers
    $('btnAddCustomer').addEventListener('click', ()=>openCustomerModal(null));
    $('btnCloseCustModal').addEventListener('click', closeCustomerModal);
    $('custModal').addEventListener('click', (e)=>{ if (e.target === $('custModal')) closeCustomerModal(); });
    $('custDirSearch').addEventListener('input', renderCustomerDir);
    $('custDirGroup').addEventListener('change', renderCustomerDir);
    $('custDirBody').addEventListener('click', (e)=>{
      const b = e.target.closest('[data-cact="edit"]');
      if (!b) return;
      openCustomerModal(b.getAttribute('data-code'));
    });
    $('custForm').addEventListener('submit', async (e)=>{
      e.preventDefault();
      const row = {
        code: $('cCode').value.trim().toUpperCase(),
        name: $('cName').value.trim(),
        phone: $('cPhone').value.trim(),
        address: $('cAddress').value.trim(),
        carrier: $('cCarrier').value.trim(),
        map_url: $('cMap').value.trim(),
        note: $('cNote').value.trim(),
      };
      if (!row.code || !row.name || !row.address){ toast('กรอกรหัส ชื่อ ที่อยู่ ให้ครบ'); return; }
      try{
        await upsertCustomer(row);
        closeCustomerModal();
        renderAll();
        toast('บันทึกข้อมูลลูกค้าแล้ว');
      }catch(err){ toast('บันทึกไม่สำเร็จ: '+(err.message||err)); }
    });
    $('btnDeleteCustomer').addEventListener('click', async ()=>{
      const code = state.editingCustomerCode || $('cCode').value.trim();
      if (!code) return;
      if (!confirm(`ลบลูกค้า ${code} ใช่ไหม?`)) return;
      try{ await deleteCustomer(code); closeCustomerModal(); renderAll(); toast('ลบลูกค้าแล้ว'); }
      catch(err){ toast('ลบไม่สำเร็จ: '+(err.message||err)); }
    });

    // settings
    $('adminLogin').addEventListener('submit', adminLogin);
    $('btnLogout').addEventListener('click', adminLogout);
    $('btnSaveCfg').addEventListener('click', saveCfg);
    $('btnTestCfg').addEventListener('click', testCfg);
    $('btnSaveSettings').addEventListener('click', saveSettings);
    $('btnImportCustomers').addEventListener('click', () => importFromSheet());
    $('btnImportPaste').addEventListener('click', async ()=>{
      const text = $('pasteData').value;
      if (!text.trim()){ toast('วางข้อมูลก่อน'); return; }
      try{
        const {headers, rows} = parseDelimited(text);
        const mapped = mapCustomerRows(headers, rows);
        const n = await importCustomers(mapped);
        $('importLog').textContent = `นำเข้าจากข้อมูลที่วาง สำเร็จ ${n} ราย`;
        toast(`นำเข้า ${n} รายแล้ว`);
      }catch(err){ $('importLog').textContent = 'นำเข้าไม่สำเร็จ: '+(err.message||err); }
    });
    $('csvInput').addEventListener('change', async (e)=>{
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try{
        const text = await file.text();
        const {headers, rows} = parseDelimited(text);
        const mapped = mapCustomerRows(headers, rows);
        const n = await importCustomers(mapped);
        $('importLog').textContent = `นำเข้าไฟล์ ${file.name} สำเร็จ ${n} ราย`;
        toast(`นำเข้า ${n} รายแล้ว`);
      }catch(err){ $('importLog').textContent = 'นำเข้าไฟล์ไม่สำเร็จ: '+(err.message||err); }
      e.target.value = '';
    });
  }

  // ---------- init ----------
  async function init(){
    const t = todayISO();
    $('entryDate').value = t;
    $('reportDate').value = t;
    $('histTo').value = t;
    const monthAgo = new Date(Date.now() - 30*86400000);
    $('histFrom').value = `${monthAgo.getFullYear()}-${String(monthAgo.getMonth()+1).padStart(2,'0')}-${String(monthAgo.getDate()).padStart(2,'0')}`;
    const savedTab = location.hash.slice(1); // อ่านก่อนมีการเปลี่ยนหน้า
    bindEvents();
    window.addEventListener('pagehide', saveDraft);
    document.addEventListener('visibilitychange', ()=>{ if (document.visibilityState === 'hidden') saveDraft(); });
    const openTab = (t)=> document.querySelector(`.nav-btn[data-tab="${CSS.escape(t)}"]`)?.click();
    if (savedTab) openTab(savedTab);
    initSupabase();
    await enterApp();
    // โหลดประวัติหลังล็อกอินและคืนค่าตัวกรองแล้ว
    if (document.querySelector('.nav-btn.active').dataset.tab === 'history') loadHistory();
    // หน้าที่ไม่มีสิทธิ์เห็น (ลูกค้า, ตั้งค่า) ให้กลับไปหน้าบันทึก
    if (document.querySelector('.nav-btn.active').hidden && !document.querySelector('main.wrap').hidden) openTab('entry');
    // โหลดรายชื่อลูกค้าใหม่ทุก 1 นาที (ไม่แตะฟอร์มที่กำลังกรอก)
    setInterval(async ()=>{
      if (state.mode !== 'supabase' || document.querySelector('main.wrap').hidden) return;
      const { data, error } = await state.sb.from('customers').select('*').order('code', {ascending:true}).limit(5000);
      if (error || !data) return;
      state.customers = data.map(normalizeCustomer);
      renderCarrierDatalist();
      renderCustomerDir();
    }, 60000);
    // ดึงข้อมูลจาก Google Sheets อัตโนมัติทันทีที่เปิดเว็บ และตั้งเวลาดึงซ้ำ
    if (Array.isArray(CFG.AUTO_SYNC_SHEETS) && CFG.AUTO_SYNC_SHEETS.length && Number(CFG.AUTO_SYNC_MINUTES || 0) > 0){
      autoSyncSheets({silent:true}).catch(console.error);
      startAutoSync();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})();
