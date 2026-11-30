-- Additive ownership snapshots: anonymous/older QR uploads remain unassigned.
alter table public.photo_downloads
  add column if not exists gallery_business_id uuid references public.businesses(id) on delete set null,
  add column if not exists gallery_device_id text;

create index if not exists photo_downloads_gallery_idx
  on public.photo_downloads (gallery_business_id, gallery_device_id, created_at desc)
  where gallery_business_id is not null;

-- Called only by the authenticated server. Storage existence excludes unfinished
-- signed uploads; QR expiry and gallery retention are intentionally independent.
create or replace function public.business_photo_gallery(
  p_business_id uuid, p_device_id text default null, p_day date default null,
  p_page integer default 1, p_ascending boolean default false, p_file_id uuid default null
) returns jsonb language sql stable security definer set search_path = public as $$
  with owned as materialized (
    select p.*, (p.created_at at time zone 'Asia/Manila')::date as day
    from public.photo_downloads p
    where p.gallery_business_id = p_business_id and p.cleanup_after > now()
      and exists (select 1 from storage.objects o
        where o.bucket_id = 'photobooth-downloads' and o.name = p.file_path)
  ), filtered as (
    select * from owned where gallery_device_id = p_device_id and day = p_day
  ), page_rows as (
    select * from filtered
    order by case when p_ascending then created_at end asc,
      case when not p_ascending then created_at end desc, id
    limit 24 offset ((greatest(1, least(p_page, 1000000)) - 1)::bigint * 24)
  )
  select jsonb_build_object(
    'devices', (select coalesce(jsonb_agg(device_id order by device_id), '[]') from (
      select device_id from public.devices where business_id = p_business_id
      union select gallery_device_id from owned
    ) d),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('date', day, 'count', n) order by day desc), '[]')
      from (select day, count(*) n from owned where gallery_device_id = p_device_id group by day) d),
    'total', (select count(*) from filtered),
    'files', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', code || '.' || split_part(file_path, '.', 2),
      'createdAt', created_at, 'expiresAt', cleanup_after) order by
      case when p_ascending then created_at end asc, case when not p_ascending then created_at end desc, id), '[]') from page_rows),
    'selected', (select jsonb_build_object('id', id, 'filePath', file_path,
      'createdAt', created_at, 'expiresAt', cleanup_after) from owned where id = p_file_id)
  );
$$;
revoke all on function public.business_photo_gallery(uuid, text, date, integer, boolean, uuid) from public, anon, authenticated;
grant execute on function public.business_photo_gallery(uuid, text, date, integer, boolean, uuid) to service_role;
