create table public.customers (
  code text primary key, name text default '', phone text default '', address text default '',
  carrier text default '', note text default '', map_url text default '',
  customer_group text, updated_at timestamptz default now()
);
create table public.deliveries (
  id text primary key, delivery_date date not null, customer_group text, code text not null,
  name text, phone text, address text, carrier text, carrier_group text, qty int default 1,
  note text, status text, created_at timestamptz default now(), trip text, round text,
  box_id text, product_code text, created_by text, vehicle_count int not null default 1
);
create index on public.deliveries (delivery_date);
create table public.trips (name text primary key, sort_order int default 0, active boolean default true);
create table public.app_settings (key text primary key, value text);
create table public.app_admins (user_id uuid primary key references auth.users(id) on delete cascade);
create table public.app_staff  (user_id uuid primary key references auth.users(id) on delete cascade);

create function public.is_admin() returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.app_admins where user_id = auth.uid()) $$;
create function public.is_staff() returns boolean language sql stable security definer set search_path = ''
as $$ select public.is_admin() or exists (select 1 from public.app_staff where user_id = auth.uid()) $$;
revoke execute on function public.is_admin(), public.is_staff() from public, anon;
grant execute on function public.is_admin(), public.is_staff() to authenticated;

alter table public.customers    enable row level security;
alter table public.deliveries   enable row level security;
alter table public.trips        enable row level security;
alter table public.app_settings enable row level security;
alter table public.app_admins   enable row level security;
alter table public.app_staff    enable row level security;

revoke all on public.customers, public.deliveries, public.trips, public.app_settings,
  public.app_admins, public.app_staff from anon, authenticated;
grant select, insert, update, delete on public.customers, public.deliveries, public.trips, public.app_settings to authenticated;
grant all on public.customers, public.deliveries, public.trips, public.app_settings, public.app_admins, public.app_staff to service_role;

create policy staff_all on public.customers  for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy staff_all on public.deliveries for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy staff_read on public.trips        for select to authenticated using (public.is_staff());
create policy admin_all  on public.trips        for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy staff_read on public.app_settings for select to authenticated using (public.is_staff());
create policy admin_all  on public.app_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());

insert into public.trips (name, sort_order) values ('คัน 1 (พี่บอล)', 1), ('คัน 2 (พี่เจมส์)', 2);
insert into public.app_settings values ('sender_name','ผู้ส่ง PW Cargo'), ('sender_phone','099-5496396');
