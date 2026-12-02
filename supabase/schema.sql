create extension if not exists pgcrypto;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique
    check (username = lower(username) and username ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null
    check (char_length(btrim(display_name)) between 1 and 40),
  share_stats boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users (id) on delete cascade,
  recipient_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  constraint friendships_not_self check (requester_id <> recipient_id)
);

create unique index friendships_unique_pair
  on public.friendships (least(requester_id, recipient_id), greatest(requester_id, recipient_id));

create table public.blocked_users (
  owner_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_id, blocked_id),
  constraint blocked_users_not_self check (owner_id <> blocked_id)
);

create table public.focus_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  duration_seconds integer not null check (duration_seconds between 60 and 31536000),
  status text not null default 'running' check (status in ('running', 'completed', 'cancelled')),
  started_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz
);

create index focus_sessions_user_status on public.focus_sessions (user_id, status);
create index friendships_requester_status on public.friendships (requester_id, status);
create index friendships_recipient_status on public.friendships (recipient_id, status);

alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.blocked_users enable row level security;
alter table public.focus_sessions enable row level security;

revoke all on public.profiles, public.friendships, public.blocked_users, public.focus_sessions from anon, authenticated;
grant usage on schema public to authenticated;
grant select on public.profiles to authenticated;
grant insert (id, username, display_name) on public.profiles to authenticated;
grant update (username, display_name, share_stats) on public.profiles to authenticated;
grant select, delete on public.friendships to authenticated;
grant update (status) on public.friendships to authenticated;
grant select on public.blocked_users to authenticated;

create or replace function public.are_users_blocked(first_user uuid, second_user uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null
    or first_user is null
    or second_user is null
    or auth.uid() not in (first_user, second_user) then
    return true;
  end if;

  return exists (
    select 1
    from public.blocked_users b
    where (b.owner_id = first_user and b.blocked_id = second_user)
       or (b.owner_id = second_user and b.blocked_id = first_user)
  );
end;
$$;

create policy "Users can view their own profile and connected profiles"
  on public.profiles for select to authenticated
  using (
    id = auth.uid()
    or exists (
      select 1
      from public.friendships f
      where f.status in ('pending', 'accepted')
        and (
          (f.requester_id = auth.uid() and f.recipient_id = profiles.id)
          or (f.recipient_id = auth.uid() and f.requester_id = profiles.id)
        )
    )
    or exists (
      select 1 from public.blocked_users b
      where b.owner_id = auth.uid() and b.blocked_id = profiles.id
    )
  );

create policy "Users can create their own profile"
  on public.profiles for insert to authenticated
  with check (id = auth.uid());

create policy "Users can update their own profile"
  on public.profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

create policy "Participants can view unblocked friend requests"
  on public.friendships for select to authenticated
  using (
    auth.uid() in (requester_id, recipient_id)
  );

create policy "Recipients can accept incoming requests"
  on public.friendships for update to authenticated
  using (recipient_id = auth.uid() and status = 'pending')
  with check (recipient_id = auth.uid() and status = 'accepted');

create policy "Participants can remove friendships or requests"
  on public.friendships for delete to authenticated
  using (auth.uid() in (requester_id, recipient_id));

create policy "Users can view their own blocks"
  on public.blocked_users for select to authenticated
  using (owner_id = auth.uid());

create or replace function public.send_friend_request(target_username text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_user_id uuid := auth.uid();
  target_user_id uuid;
  request_id uuid;
begin
  if current_user_id is null then
    raise exception 'Sign in to send friend requests';
  end if;

  select p.id into target_user_id
  from public.profiles p
  where p.username = lower(btrim(target_username))
  limit 1;

  if target_user_id is null then
    raise exception 'No Still. Friends user has that username';
  end if;
  if target_user_id = current_user_id then
    raise exception 'You cannot add yourself';
  end if;
  if public.are_users_blocked(current_user_id, target_user_id) then
    raise exception 'This friend request cannot be sent';
  end if;
  if exists (
    select 1 from public.friendships f
    where least(f.requester_id, f.recipient_id) = least(current_user_id, target_user_id)
      and greatest(f.requester_id, f.recipient_id) = greatest(current_user_id, target_user_id)
  ) then
    raise exception 'A friend request or friendship already exists';
  end if;

  insert into public.friendships (requester_id, recipient_id)
  values (current_user_id, target_user_id)
  returning id into request_id;

  return request_id;
end;
$$;

create or replace function public.block_user(target_user uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then
    raise exception 'Sign in to block users';
  end if;
  if target_user is null or target_user = current_user_id then
    raise exception 'Invalid user to block';
  end if;

  insert into public.blocked_users (owner_id, blocked_id)
  values (current_user_id, target_user)
  on conflict (owner_id, blocked_id) do nothing;

  delete from public.friendships f
  where least(f.requester_id, f.recipient_id) = least(current_user_id, target_user)
    and greatest(f.requester_id, f.recipient_id) = greatest(current_user_id, target_user);
end;
$$;

create or replace function public.unblock_user(target_user uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to unblock users';
  end if;

  delete from public.blocked_users
  where owner_id = auth.uid() and blocked_id = target_user;
end;
$$;

create or replace function public.start_focus_session(session_duration_seconds integer)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_user_id uuid := auth.uid();
  session_id uuid;
  sharing_enabled boolean;
begin
  if current_user_id is null then
    raise exception 'Sign in to sync focus sessions with friends';
  end if;
  if session_duration_seconds is null or session_duration_seconds not between 60 and 31536000 then
    raise exception 'Friend-tracked sessions must be between 1 minute and 365 days';
  end if;
  select p.share_stats into sharing_enabled
  from public.profiles p
  where p.id = current_user_id;
  if sharing_enabled is distinct from true then
    raise exception 'Turn on stats sharing before syncing focus sessions';
  end if;

  insert into public.focus_sessions (user_id, duration_seconds)
  values (current_user_id, session_duration_seconds)
  returning id into session_id;

  return session_id;
end;
$$;

create or replace function public.complete_focus_session(p_session_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_user_id uuid := auth.uid();
  sharing_enabled boolean;
begin
  if current_user_id is null then
    raise exception 'Sign in to sync focus sessions with friends';
  end if;

  select p.share_stats into sharing_enabled
  from public.profiles p
  where p.id = current_user_id;
  if sharing_enabled is distinct from true then
    update public.focus_sessions s
    set status = 'cancelled'
    where s.id = p_session_id
      and s.user_id = current_user_id
      and s.status = 'running';
    return false;
  end if;

  update public.focus_sessions s
  set status = 'completed', completed_at = clock_timestamp()
  where s.id = p_session_id
    and s.user_id = current_user_id
    and s.status = 'running'
    and s.started_at + s.duration_seconds * interval '1 second' <= clock_timestamp();

  if found then
    return true;
  end if;

  if exists (
    select 1 from public.focus_sessions s
    where s.id = p_session_id
      and s.user_id = current_user_id
      and s.status = 'completed'
  ) then
    return true;
  end if;

  raise exception 'This focus session is not ready to complete';
end;
$$;

create or replace function public.cancel_focus_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to sync focus sessions with friends';
  end if;

  update public.focus_sessions s
  set status = 'cancelled'
  where s.id = p_session_id
    and s.user_id = auth.uid()
    and s.status = 'running';
end;
$$;

create or replace function public.get_friends_leaderboard()
returns table (
  user_id uuid,
  username text,
  display_name text,
  completed_seconds bigint,
  attempted_seconds bigint,
  completed_sessions bigint
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with visible_users as (
    select auth.uid() as user_id
    where auth.uid() is not null
    union
    select case when f.requester_id = auth.uid() then f.recipient_id else f.requester_id end
    from public.friendships f
    where f.status = 'accepted'
      and auth.uid() in (f.requester_id, f.recipient_id)
      and not public.are_users_blocked(f.requester_id, f.recipient_id)
  )
  select
    p.id,
    p.username,
    p.display_name,
    coalesce(sum(s.duration_seconds) filter (where s.status = 'completed'), 0)::bigint,
    coalesce(sum(s.duration_seconds), 0)::bigint,
    count(s.id) filter (where s.status = 'completed')::bigint
  from visible_users v
  join public.profiles p on p.id = v.user_id
  left join public.focus_sessions s on s.user_id = p.id
  where p.id = auth.uid() or p.share_stats
  group by p.id, p.username, p.display_name
  order by coalesce(sum(s.duration_seconds) filter (where s.status = 'completed'), 0) desc,
    p.username asc;
$$;

revoke all on function public.are_users_blocked(uuid, uuid) from public;
revoke all on function public.send_friend_request(text) from public;
revoke all on function public.block_user(uuid) from public;
revoke all on function public.unblock_user(uuid) from public;
revoke all on function public.start_focus_session(integer) from public;
revoke all on function public.complete_focus_session(uuid) from public;
revoke all on function public.cancel_focus_session(uuid) from public;
revoke all on function public.get_friends_leaderboard() from public;

grant execute on function public.send_friend_request(text) to authenticated;
grant execute on function public.block_user(uuid) to authenticated;
grant execute on function public.unblock_user(uuid) to authenticated;
grant execute on function public.start_focus_session(integer) to authenticated;
grant execute on function public.complete_focus_session(uuid) to authenticated;
grant execute on function public.cancel_focus_session(uuid) to authenticated;
grant execute on function public.get_friends_leaderboard() to authenticated;
