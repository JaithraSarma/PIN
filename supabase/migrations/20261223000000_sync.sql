-- Pin's whole server side. Clients call it directly, so every rule has to hold here.
-- The server stores ciphertext and never holds a key. See docs/threat-model.md.

create table public.vaults (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  v smallint not null,
  salt text not null check (octet_length(salt) <= 64),
  wrapped_key text not null check (octet_length(wrapped_key) <= 256),
  wrap_iv text not null check (octet_length(wrap_iv) <= 64),
  rev bigint not null default 0
);

create table public.pins (
  user_id uuid not null references public.vaults (user_id) on delete cascade,
  pin_id uuid not null,
  updated_at bigint not null,
  rev bigint not null,
  iv text not null check (octet_length(iv) <= 64),
  ciphertext text not null check (octet_length(ciphertext) <= 262144),
  primary key (user_id, pin_id),
  unique (user_id, rev)
);

create table public.shares (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (octet_length(title) <= 2000),
  summary text not null check (octet_length(summary) <= 8000),
  url text not null check (octet_length(url) <= 4000 and url ~ '^https?://'),
  created_at timestamptz not null default now()
);
create index shares_user_id on public.shares (user_id);

alter table public.vaults enable row level security;
alter table public.pins enable row level security;
alter table public.shares enable row level security;

create policy "Read own vault" on public.vaults
  for select to authenticated using (user_id = (select auth.uid()));
create policy "Create own vault" on public.vaults
  for insert to authenticated with check (user_id = (select auth.uid()));

create policy "Read own pins" on public.pins
  for select to authenticated using (user_id = (select auth.uid()));

create policy "Read own shares" on public.shares
  for select to authenticated using (user_id = (select auth.uid()));
create policy "Create own shares" on public.shares
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "Delete own shares" on public.shares
  for delete to authenticated using (user_id = (select auth.uid()));

-- Supabase may grant everything on new tables, including truncate, which skips row level security.
revoke all on public.vaults, public.pins, public.shares from public, anon, authenticated;
grant select on public.vaults, public.pins, public.shares to authenticated;
-- No update or delete: replacing a wrapped key would destroy the pins encrypted under it.
grant insert (v, salt, wrapped_key, wrap_iv) on public.vaults to authenticated;
grant insert (id, title, summary, url) on public.shares to authenticated;
grant delete on public.shares to authenticated;

create function public.limit_shares() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- One insert at a time for each user. Two at once would not count each other's row.
  perform pg_advisory_xact_lock(hashtextextended('shares ' || new.user_id, 0));
  if (select count(*) from public.shares where user_id = new.user_id) >= 100 then
    raise exception 'At most 100 shares' using errcode = 'PIN01';
  end if;
  return new;
end;
$$;
create trigger limit_shares before insert on public.shares
  for each row execute function public.limit_shares();

-- Stores the rows that are newer than what is there. Returns the ids it refused, and whether that
-- was because the account is full: 10,000 pins or 50 MB. If not, those rows are too large.
-- Older and repeated rows are ignored, so a push can be retried safely.
create function public.push_pins(rows jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me constant uuid := auth.uid();
  last_rev bigint;
  total bigint;
  used bigint;
  item record;
  size bigint;
  stored bigint;
  stored_size bigint;
  is_full boolean;
  rejected uuid[] := '{}';
  is_any_full boolean := false;
begin
  if jsonb_typeof(rows) is distinct from 'array' or jsonb_array_length(rows) > 100 then
    raise exception 'Expected an array of at most 100 pins' using errcode = '22023';
  end if;

  -- The lock keeps the limits exact and makes revs commit in order. Otherwise a reader could see rev 6 before rev 5 exists,
  -- move its cursor to 6 and never fetch 5.
  select vaults.rev into last_rev from public.vaults where user_id = me for update;
  if not found then
    raise exception 'No vault' using errcode = 'P0002';
  end if;
  select count(*), coalesce(sum(octet_length(ciphertext)), 0) into total, used
    from public.pins where user_id = me;

  for item in
    select * from jsonb_to_recordset(rows)
      as r (pin_id uuid, updated_at bigint, iv text, ciphertext text)
  loop
    stored := null;
    stored_size := null;
    select pins.updated_at, octet_length(pins.ciphertext) into stored, stored_size
      from public.pins where user_id = me and pin_id = item.pin_id;
    continue when stored >= item.updated_at;

    size := octet_length(item.ciphertext);
    is_full := (stored is null and total >= 10000)
      or (size > coalesce(stored_size, 0) and used - coalesce(stored_size, 0) + size > 52428800);
    if size > 262144 or is_full then
      rejected := rejected || item.pin_id;
      is_any_full := is_any_full or (is_full and size <= 262144);
      continue;
    end if;

    last_rev := last_rev + 1;
    if stored is null then
      total := total + 1;
    end if;
    used := used - coalesce(stored_size, 0) + size;
    insert into public.pins (user_id, pin_id, updated_at, rev, iv, ciphertext)
      values (me, item.pin_id, item.updated_at, last_rev, item.iv, item.ciphertext)
      on conflict (user_id, pin_id) do update set
        updated_at = excluded.updated_at,
        rev = excluded.rev,
        iv = excluded.iv,
        ciphertext = excluded.ciphertext;
  end loop;

  update public.vaults set rev = last_rev where user_id = me;
  return jsonb_build_object('rejected', rejected, 'full', is_any_full);
end;
$$;

-- The only way to read a share without signing in. It needs the id, so shares cannot be listed.
create function public.get_share(id uuid)
returns table (title text, summary text, url text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select s.title, s.summary, s.url, s.created_at from public.shares s where s.id = get_share.id;
$$;

create function public.delete_me() returns void
language sql security definer set search_path = ''
as $$
  delete from auth.users where id = auth.uid();
$$;

revoke all on function
  public.push_pins(jsonb), public.get_share(uuid), public.delete_me(), public.limit_shares()
  from public, anon, authenticated;
grant execute on function public.push_pins(jsonb), public.delete_me() to authenticated;
grant execute on function public.get_share(uuid) to anon, authenticated;
