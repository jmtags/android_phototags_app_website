-- Business-owned display names only; device identities and licensing are unchanged.
create table if not exists public.business_device_labels (
  business_id uuid not null references public.businesses(id) on delete cascade,
  device_id text not null check (length(device_id) between 1 and 200),
  label text not null check (length(label) between 1 and 80 and label !~ '[[:cntrl:]]'),
  primary key (business_id, device_id)
);
alter table public.business_device_labels enable row level security;
revoke all on public.business_device_labels from public, anon, authenticated;

create or replace function public.business_gallery_device_labels(
  p_business_id uuid, p_device_id text default null, p_label text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if p_device_id is not null then
    if not exists (select 1 from devices where business_id = p_business_id and device_id = p_device_id)
      and not exists (select 1 from photo_downloads where gallery_business_id = p_business_id
        and gallery_device_id = p_device_id and cleanup_after > now()) then
      return jsonb_build_object('forbidden', true);
    end if;
    if p_label is null or length(btrim(p_label)) > 80 or p_label ~ '[[:cntrl:]]' then
      raise exception 'Invalid device label';
    end if;
    if btrim(p_label) = '' then
      delete from business_device_labels where business_id = p_business_id and device_id = p_device_id;
    else
      insert into business_device_labels (business_id, device_id, label)
        values (p_business_id, p_device_id, btrim(p_label))
        on conflict (business_id, device_id) do update set label = excluded.label;
    end if;
  end if;
  return jsonb_build_object('labels', coalesce((select jsonb_object_agg(device_id, label)
    from business_device_labels where business_id = p_business_id), '{}'::jsonb));
end;
$$;
revoke all on function public.business_gallery_device_labels(uuid,text,text) from public, anon, authenticated;
grant execute on function public.business_gallery_device_labels(uuid,text,text) to service_role;
