-- ให้แก้ "การตั้งค่า" ได้เฉพาะผู้ดูแล รันใน Supabase SQL Editor
-- ขั้นที่ 1: Authentication > Users > Add user (อีเมล + รหัสผ่านของคุณ)
-- ขั้นที่ 2: แก้อีเมลในบรรทัดท้ายไฟล์ แล้วรันทั้งไฟล์

create table if not exists public.app_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.app_admins enable row level security;  -- ไม่มี policy = แก้จากหน้าเว็บไม่ได้

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.app_admins where user_id = auth.uid()) $$;
grant execute on function public.is_admin() to anon, authenticated;

-- ลบ policy เดิมของ app_settings ทั้งหมด (ถ้าเหลือไว้ คนอื่นอาจยังเขียนได้)
do $$ declare p record; begin
  for p in select policyname from pg_policies where schemaname='public' and tablename='app_settings' loop
    execute format('drop policy %I on public.app_settings', p.policyname);
  end loop;
end $$;
alter table public.app_settings enable row level security;
-- ทุกคนอ่านได้ (ใช้พิมพ์หัวใบปะหน้า) แต่เขียนได้เฉพาะผู้ดูแล
create policy pw_settings_read on public.app_settings for select to anon, authenticated using (true);
create policy pw_settings_admin on public.app_settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ให้ผู้ดูแลที่ล็อกอินแล้วยังใช้ข้อมูลงานได้ตามปกติ
do $$ declare t text; begin
  foreach t in array array['customers','deliveries','trips'] loop
    continue when to_regclass('public.' || t) is null;
    execute format('drop policy if exists pw_admin_all on public.%I', t);
    execute format('create policy pw_admin_all on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;

insert into public.app_admins (user_id)
select id from auth.users where email = 'pwcargo.admin@gmail.com'
on conflict do nothing;

-- ต้องได้ 1 แถว ถ้าได้ 0 แปลว่าอีเมลไม่ตรง
select u.email from public.app_admins a join auth.users u on u.id = a.user_id;
