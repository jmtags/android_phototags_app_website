-- Read-only, completed-upload cursor for the selected business device.
create or replace function public.business_photo_gallery_watch(
  p_business_id uuid, p_device_id text, p_after timestamptz default null,
  p_after_id uuid default '00000000-0000-0000-0000-000000000000'
) returns jsonb language sql stable security definer set search_path = public as $$
  with arrivals as materialized (
    select p.id, p.code || '.' || split_part(p.file_path, '.', 2) as name,
      o.created_at as arrived_at
    from public.photo_downloads p
    join storage.objects o on o.bucket_id = 'photobooth-downloads' and o.name = p.file_path
    where p.gallery_business_id = p_business_id and p.gallery_device_id = p_device_id
      and p.cleanup_after > now() and p_after is not null
      and (o.created_at, p.id) > (p_after, p_after_id)
    order by o.created_at, p.id limit 24
  )
  select jsonb_build_object(
    'files', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name)
      order by arrived_at, id), '[]') from arrivals),
    'cursor', coalesce((select jsonb_build_object('after', arrived_at, 'afterId', id)
      from arrivals order by arrived_at desc, id desc limit 1),
      jsonb_build_object('after', coalesce(p_after, now()), 'afterId', p_after_id))
  );
$$;
revoke all on function public.business_photo_gallery_watch(uuid, text, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.business_photo_gallery_watch(uuid, text, timestamptz, uuid) to service_role;
