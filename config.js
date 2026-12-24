// ตั้งค่าการเชื่อมต่อ Supabase: Project Settings > API
// ใช้ anon public key (การเขียน/อ่านควบคุมด้วย RLS policy ใน schema.sql)
window.PW_CONFIG = {
  SUPABASE_URL: 'https://iryrzrcegspzrswzxsls.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlyeXJ6cmNlZ3NwenJzd3p4c2xzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgxMDg1MDksImV4cCI6MjExMzY4NDUwOX0.XsRmNB1F5fXj_78RUyAa7wvzkaBXnqvPUGQ9gw_Y8Ks',
  // ชื่อแอป
  APP_NAME: 'PW Cargo',
  // Google Sheet ID (ส่วนที่อยู่ระหว่าง /d/ กับ /edit)
  SHEET_CUSTOMERS_ID: '1XiGoycI3JY7M_95xuD2kCNprbWbGtxWRRCedpCsFZcg', // ชีตหลัก (ข้อมูลลูกค้า)
  SHEET_3_ID: '1NqG0W3kmYJILG-uw4eY8EXuh88N8S-o8sH75dSNemp8',        // ชีตที่ 2 (รหัสลูกค้า PW CARGO)

  // ดึงข้อมูลจาก Google Sheets อัตโนมัติ (ไม่ต้องมากดโหลดเอง) — ใช้แค่ 2 ชีตนี้
  AUTO_SYNC_SHEETS: [], // ปิดไว้: ให้ apps-script/sync.gs ซิงก์ชีตเข้า Supabase แทน
  AUTO_SYNC_MINUTES: 10,                  // ดึงซ้ำทุกกี่นาที (0 = ปิดการดึงซ้ำ)

  // ตัวเลือกช่อง "รอบรถ" (แก้เพิ่ม/ลดได้ที่นี่)
  DEFAULT_ROUNDS: ['รอบ 1', 'รอบ 2', 'รอบ 3'],
};
