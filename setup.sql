-- ============================================================
--  SISB 7A Classroom: database setup for Supabase
--  Paste this whole file into Supabase → SQL Editor → Run.
--  Safe to run again later; it won't delete accounts or posts.
-- ============================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------- tables (locked: the website only uses the functions below) ----------
create table if not exists public.accounts (
  username      text primary key,
  display_name  text not null,
  password_hash text,                       -- null = password not set yet
  role          text not null check (role in ('admin', 'creator', 'student')),
  created_by    text,
  created_at    timestamptz not null default now()
);

create table if not exists public.sessions (
  token      uuid primary key default gen_random_uuid(),
  username   text not null references public.accounts(username) on delete cascade,
  expires_at timestamptz not null default now() + interval '30 days'
);

create table if not exists public.announcements (
  id         bigint generated always as identity primary key,
  body       text not null check (length(body) between 1 and 5000),
  author     text references public.accounts(username) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.comments (
  id              bigint generated always as identity primary key,
  announcement_id bigint not null references public.announcements(id) on delete cascade,
  body            text not null check (length(body) between 1 and 1000),
  author          text references public.accounts(username) on delete cascade,
  created_at      timestamptz not null default now()
);

alter table public.accounts      enable row level security;
alter table public.sessions      enable row level security;
alter table public.announcements enable row level security;
alter table public.comments      enable row level security;
revoke all on public.accounts, public.sessions, public.announcements, public.comments from anon, authenticated;

-- ---------- built-in accounts ----------
-- Teacher/admin: password is chosen on the website the first time.
insert into public.accounts (username, display_name, role)
values ('tonkla', 'Tonkla', 'admin')
on conflict (username) do nothing;

-- Shared sign-up login: can ONLY create student accounts.
insert into public.accounts (username, display_name, role, password_hash)
values ('sisb', 'Sign-up', 'creator', extensions.crypt('sisb7a', extensions.gen_salt('bf')))
on conflict (username) do nothing;

-- ---------- helpers ----------
create or replace function public._me(p_token uuid)
returns public.accounts
language plpgsql security definer set search_path = public, extensions as $$
declare a public.accounts;
begin
  select acc.* into a
  from public.sessions s join public.accounts acc on acc.username = s.username
  where s.token = p_token and s.expires_at > now();
  if a.username is null then
    raise exception 'Please log in again.' using errcode = 'P0001';
  end if;
  return a;
end $$;

create or replace function public._session_json(a public.accounts)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare t uuid;
begin
  delete from public.sessions where expires_at < now();
  insert into public.sessions (username) values (a.username) returning token into t;
  return json_build_object('token', t, 'username', a.username, 'display_name', a.display_name, 'role', a.role);
end $$;

-- ---------- login ----------
create or replace function public.admin_needs_setup()
returns boolean
language sql security definer set search_path = public, extensions as $$
  select exists (select 1 from public.accounts where username = 'tonkla' and password_hash is null);
$$;

create or replace function public.admin_setup(p_password text)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare a public.accounts;
begin
  if length(coalesce(p_password, '')) < 4 then
    raise exception 'Password must be at least 4 characters.' using errcode = 'P0001';
  end if;
  update public.accounts set password_hash = crypt(p_password, gen_salt('bf'))
  where username = 'tonkla' and password_hash is null
  returning * into a;
  if a.username is null then
    raise exception 'The teacher password is already set.' using errcode = 'P0001';
  end if;
  return public._session_json(a);
end $$;

create or replace function public.login(p_username text, p_password text)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare a public.accounts;
begin
  select * into a from public.accounts where username = lower(trim(p_username));
  if a.username is null or a.password_hash is null
     or a.password_hash <> crypt(coalesce(p_password, ''), a.password_hash) then
    perform pg_sleep(0.5);
    raise exception 'Wrong username or password.' using errcode = 'P0001';
  end if;
  return public._session_json(a);
end $$;

create or replace function public.logout(p_token uuid)
returns void
language sql security definer set search_path = public, extensions as $$
  delete from public.sessions where token = p_token;
$$;

-- ---------- accounts ----------
create or replace function public.create_account(p_token uuid, p_username text, p_display_name text, p_password text, p_role text default 'student')
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts; u text := lower(trim(p_username)); r text := coalesce(p_role, 'student');
begin
  me := public._me(p_token);
  if me.role not in ('admin', 'creator') then
    raise exception 'You are not allowed to create accounts.' using errcode = 'P0001';
  end if;
  if me.role <> 'admin' then r := 'student'; end if;
  if r not in ('admin', 'student') then
    raise exception 'Unknown account type.' using errcode = 'P0001';
  end if;
  if u !~ '^[a-z0-9._-]{3,30}$' then
    raise exception 'Username must be 3-30 characters: letters, numbers, dot, dash or underscore (no spaces).' using errcode = 'P0001';
  end if;
  if length(trim(coalesce(p_display_name, ''))) = 0 or length(trim(p_display_name)) > 60 then
    raise exception 'Please type a name (60 characters max).' using errcode = 'P0001';
  end if;
  if length(coalesce(p_password, '')) < 4 then
    raise exception 'Password must be at least 4 characters.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.accounts where username = u) then
    raise exception 'The username "%" is already taken.', u using errcode = 'P0001';
  end if;
  insert into public.accounts (username, display_name, password_hash, role, created_by)
  values (u, trim(p_display_name), crypt(p_password, gen_salt('bf')), r, me.username);
end $$;

create or replace function public.list_accounts(p_token uuid)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts;
begin
  me := public._me(p_token);
  if me.role <> 'admin' then raise exception 'Teachers only.' using errcode = 'P0001'; end if;
  return coalesce((
    select json_agg(json_build_object('username', username, 'display_name', display_name, 'role', role, 'created_at', created_at)
                    order by role, display_name)
    from public.accounts
  ), '[]'::json);
end $$;

create or replace function public.delete_account(p_token uuid, p_username text)
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts;
begin
  me := public._me(p_token);
  if me.role <> 'admin' then raise exception 'Teachers only.' using errcode = 'P0001'; end if;
  if p_username in ('tonkla', 'sisb') or p_username = me.username then
    raise exception 'That account can''t be deleted.' using errcode = 'P0001';
  end if;
  delete from public.accounts where username = p_username;
end $$;

create or replace function public.reset_password(p_token uuid, p_username text, p_password text)
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts;
begin
  me := public._me(p_token);
  if me.role <> 'admin' then raise exception 'Teachers only.' using errcode = 'P0001'; end if;
  if length(coalesce(p_password, '')) < 4 then
    raise exception 'Password must be at least 4 characters.' using errcode = 'P0001';
  end if;
  update public.accounts set password_hash = crypt(p_password, gen_salt('bf')) where username = p_username;
  delete from public.sessions where username = p_username;
end $$;

-- ---------- announcements ----------
create or replace function public.get_stream(p_token uuid)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts;
begin
  me := public._me(p_token);
  if me.role = 'creator' then raise exception 'This login can only create accounts.' using errcode = 'P0001'; end if;
  return coalesce((
    select json_agg(json_build_object(
      'id', a.id, 'body', a.body, 'created_at', a.created_at,
      'author', coalesce(acc.display_name, 'Teacher'),
      'comments', coalesce((
        select json_agg(json_build_object('id', c.id, 'body', c.body, 'created_at', c.created_at,
                                          'author', cacc.display_name, 'mine', c.author = me.username)
                        order by c.created_at)
        from public.comments c left join public.accounts cacc on cacc.username = c.author
        where c.announcement_id = a.id), '[]'::json)
    ) order by a.created_at desc)
    from public.announcements a left join public.accounts acc on acc.username = a.author
  ), '[]'::json);
end $$;

create or replace function public.post_announcement(p_token uuid, p_body text)
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts;
begin
  me := public._me(p_token);
  if me.role <> 'admin' then raise exception 'Only teachers can post announcements.' using errcode = 'P0001'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Write something first.' using errcode = 'P0001'; end if;
  insert into public.announcements (body, author) values (trim(p_body), me.username);
end $$;

create or replace function public.delete_announcement(p_token uuid, p_id bigint)
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts;
begin
  me := public._me(p_token);
  if me.role <> 'admin' then raise exception 'Teachers only.' using errcode = 'P0001'; end if;
  delete from public.announcements where id = p_id;
end $$;

create or replace function public.add_comment(p_token uuid, p_announcement_id bigint, p_body text)
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts;
begin
  me := public._me(p_token);
  if me.role = 'creator' then raise exception 'This login can only create accounts.' using errcode = 'P0001'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Write something first.' using errcode = 'P0001'; end if;
  if length(trim(p_body)) > 1000 then raise exception 'Comment is too long.' using errcode = 'P0001'; end if;
  insert into public.comments (announcement_id, body, author) values (p_announcement_id, trim(p_body), me.username);
end $$;

create or replace function public.delete_comment(p_token uuid, p_id bigint)
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts;
begin
  me := public._me(p_token);
  delete from public.comments where id = p_id and (author = me.username or me.role = 'admin');
end $$;

-- ---------- proof builder ----------
-- steps: [{ "text": "...", "reason": "...", "group": 0 }, ...] in the CORRECT order.
-- Steps that share a group number may go in any order among themselves
-- (e.g. two "Given" lines). Groups must be consecutive.
create table if not exists public.proofs (
  id         bigint generated always as identity primary key,
  title      text not null check (length(title) between 1 and 120),
  prompt     text not null default '' check (length(prompt) <= 2000),
  steps      jsonb not null,
  salt       text not null default gen_random_uuid()::text,
  published  boolean not null default true,
  author     text references public.accounts(username) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.proof_attempts (
  proof_id  bigint not null references public.proofs(id) on delete cascade,
  username  text not null references public.accounts(username) on delete cascade,
  attempts  int not null default 0,
  solved_at timestamptz,
  primary key (proof_id, username)
);

alter table public.proofs         enable row level security;
alter table public.proof_attempts enable row level security;
revoke all on public.proofs, public.proof_attempts from anon, authenticated;

-- A step's public id: can't be turned back into its position without the proof's secret salt.
create or replace function public._step_key(p_salt text, p_index int)
returns text
language sql immutable set search_path = public, extensions as $$
  select substr(encode(digest(p_salt || ':' || p_index, 'sha256'), 'hex'), 1, 12);
$$;

create or replace function public.list_proofs(p_token uuid)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts;
begin
  me := public._me(p_token);
  if me.role = 'creator' then raise exception 'This login can only create accounts.' using errcode = 'P0001'; end if;
  return coalesce((
    select json_agg(json_build_object(
      'id', p.id, 'title', p.title, 'prompt', p.prompt, 'published', p.published,
      'step_count', jsonb_array_length(p.steps), 'created_at', p.created_at,
      'my_attempts', coalesce(a.attempts, 0), 'solved', a.solved_at is not null,
      'solved_count', case when me.role = 'admin' then (select count(*) from public.proof_attempts x where x.proof_id = p.id and x.solved_at is not null) end,
      'tried_count',  case when me.role = 'admin' then (select count(*) from public.proof_attempts x where x.proof_id = p.id) end
    ) order by p.created_at desc)
    from public.proofs p
    left join public.proof_attempts a on a.proof_id = p.id and a.username = me.username
    where p.published or me.role = 'admin'
  ), '[]'::json);
end $$;

-- Steps in a random order, for solving.
create or replace function public.get_proof(p_token uuid, p_id bigint)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts; p public.proofs;
begin
  me := public._me(p_token);
  if me.role = 'creator' then raise exception 'This login can only create accounts.' using errcode = 'P0001'; end if;
  select * into p from public.proofs where id = p_id and (published or me.role = 'admin');
  if p.id is null then raise exception 'That proof was not found.' using errcode = 'P0001'; end if;
  return json_build_object(
    'id', p.id, 'title', p.title, 'prompt', p.prompt,
    'steps', (select json_agg(json_build_object('key', public._step_key(p.salt, (s.i - 1)::int), 'text', s.v->>'text', 'reason', coalesce(s.v->>'reason', '')) order by random())
              from jsonb_array_elements(p.steps) with ordinality as s(v, i)));
end $$;

-- Returns { correct, first_wrong } where first_wrong is the 0-based position the chain breaks.
create or replace function public.check_proof(p_token uuid, p_id bigint, p_order text[])
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts; p public.proofs; n int; i int; idx int; broken int := null;
begin
  me := public._me(p_token);
  if me.role = 'creator' then raise exception 'This login can only create accounts.' using errcode = 'P0001'; end if;
  select * into p from public.proofs where id = p_id and (published or me.role = 'admin');
  if p.id is null then raise exception 'That proof was not found.' using errcode = 'P0001'; end if;
  n := jsonb_array_length(p.steps);
  if coalesce(array_length(p_order, 1), 0) <> n then
    raise exception 'Please use every step exactly once.' using errcode = 'P0001';
  end if;
  if (select count(distinct x) from unnest(p_order) x) <> n then
    raise exception 'Please use every step exactly once.' using errcode = 'P0001';
  end if;
  for i in 0 .. n - 1 loop
    idx := null;
    select k into idx from generate_series(0, n - 1) k where public._step_key(p.salt, k) = p_order[i + 1];
    if idx is null then raise exception 'Please reload the proof and try again.' using errcode = 'P0001'; end if;
    if coalesce((p.steps->idx->>'group')::int, idx) <> coalesce((p.steps->i->>'group')::int, i) then
      broken := i; exit;
    end if;
  end loop;
  if me.role = 'student' then
    insert into public.proof_attempts as a (proof_id, username, attempts, solved_at)
    values (p.id, me.username, 1, case when broken is null then now() end)
    on conflict (proof_id, username) do update
      set attempts = a.attempts + 1,
          solved_at = coalesce(a.solved_at, excluded.solved_at);
  end if;
  return json_build_object('correct', broken is null, 'first_wrong', broken);
end $$;

-- Teacher: full proof in the correct order, for editing.
create or replace function public.admin_get_proof(p_token uuid, p_id bigint)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts; p public.proofs;
begin
  me := public._me(p_token);
  if me.role <> 'admin' then raise exception 'Teachers only.' using errcode = 'P0001'; end if;
  select * into p from public.proofs where id = p_id;
  if p.id is null then raise exception 'That proof was not found.' using errcode = 'P0001'; end if;
  return json_build_object('id', p.id, 'title', p.title, 'prompt', p.prompt, 'steps', p.steps, 'published', p.published);
end $$;

create or replace function public.save_proof(p_token uuid, p_id bigint, p_title text, p_prompt text, p_steps jsonb, p_published boolean)
returns bigint
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts; n int; i int; g int; prev int := -1; s jsonb; new_id bigint; old_steps jsonb;
begin
  me := public._me(p_token);
  if me.role <> 'admin' then raise exception 'Teachers only.' using errcode = 'P0001'; end if;
  if length(trim(coalesce(p_title, ''))) = 0 then raise exception 'Give the proof a title.' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_steps) <> 'array' then raise exception 'Steps are missing.' using errcode = 'P0001'; end if;
  n := jsonb_array_length(p_steps);
  if n < 2 or n > 30 then raise exception 'A proof needs between 2 and 30 steps.' using errcode = 'P0001'; end if;
  for i in 0 .. n - 1 loop
    s := p_steps->i;
    if length(trim(coalesce(s->>'text', ''))) = 0 or length(s->>'text') > 300 then
      raise exception 'Step % is empty or too long (300 characters max).', i + 1 using errcode = 'P0001';
    end if;
    if length(coalesce(s->>'reason', '')) > 200 then
      raise exception 'The reason on step % is too long (200 characters max).', i + 1 using errcode = 'P0001';
    end if;
    g := coalesce((s->>'group')::int, i);
    if g < prev then raise exception 'Steps that can swap must be next to each other.' using errcode = 'P0001'; end if;
    prev := g;
  end loop;

  if p_id is null then
    insert into public.proofs (title, prompt, steps, published, author)
    values (trim(p_title), coalesce(trim(p_prompt), ''), p_steps, coalesce(p_published, true), me.username)
    returning id into new_id;
    return new_id;
  end if;

  select steps into old_steps from public.proofs where id = p_id;
  if old_steps is null then raise exception 'That proof was not found.' using errcode = 'P0001'; end if;
  update public.proofs
     set title = trim(p_title), prompt = coalesce(trim(p_prompt), ''), steps = p_steps,
         published = coalesce(p_published, true),
         salt = case when old_steps is distinct from p_steps then gen_random_uuid()::text else salt end
   where id = p_id;
  if old_steps is distinct from p_steps then
    delete from public.proof_attempts where proof_id = p_id;  -- steps changed: old results no longer apply
  end if;
  return p_id;
end $$;

create or replace function public.delete_proof(p_token uuid, p_id bigint)
returns void
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts;
begin
  me := public._me(p_token);
  if me.role <> 'admin' then raise exception 'Teachers only.' using errcode = 'P0001'; end if;
  delete from public.proofs where id = p_id;
end $$;

create or replace function public.proof_results(p_token uuid, p_id bigint)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare me public.accounts;
begin
  me := public._me(p_token);
  if me.role <> 'admin' then raise exception 'Teachers only.' using errcode = 'P0001'; end if;
  return coalesce((
    select json_agg(json_build_object('display_name', acc.display_name, 'username', acc.username,
                                      'attempts', coalesce(a.attempts, 0), 'solved_at', a.solved_at)
                    order by a.solved_at is null, a.solved_at, acc.display_name)
    from public.accounts acc
    left join public.proof_attempts a on a.username = acc.username and a.proof_id = p_id
    where acc.role = 'student'
  ), '[]'::json);
end $$;

-- ---------- permissions: the website may call these functions, nothing else ----------
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.admin_needs_setup(), public.admin_setup(text), public.login(text, text), public.logout(uuid),
  public.create_account(uuid, text, text, text, text), public.list_accounts(uuid),
  public.delete_account(uuid, text), public.reset_password(uuid, text, text),
  public.get_stream(uuid), public.post_announcement(uuid, text), public.delete_announcement(uuid, bigint),
  public.add_comment(uuid, bigint, text), public.delete_comment(uuid, bigint),
  public.list_proofs(uuid), public.get_proof(uuid, bigint), public.check_proof(uuid, bigint, text[]),
  public.admin_get_proof(uuid, bigint), public.save_proof(uuid, bigint, text, text, jsonb, boolean),
  public.delete_proof(uuid, bigint), public.proof_results(uuid, bigint)
to anon;
