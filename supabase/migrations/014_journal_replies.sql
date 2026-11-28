begin;

create table public.journal_discussions (
  entry_slug text primary key check (entry_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title text not null,
  replies_open boolean not null default true
);

insert into public.journal_discussions (entry_slug, title)
values
  ('mobile-reading-mode', 'A New Way to Read on EverDraft'),
  ('a-direct-line-to-your-readers', 'A Direct Line to Your Readers'),
  ('first-draft-of-everdraft', 'The First Draft of EverDraft'),
  ('story-sitting-in-google-docs', 'What to Do With a Story Sitting in Google Docs');

create table public.journal_replies (
  id bigint generated always as identity primary key,
  entry_slug text not null references public.journal_discussions(entry_slug) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  author_name text not null,
  body text not null check (char_length(body) between 1 and 2000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);

create index journal_replies_entry_status_id_idx on public.journal_replies (entry_slug, status, id);
create index journal_replies_status_id_idx on public.journal_replies (status, id);
create index journal_replies_author_date_idx on public.journal_replies (author_id, created_at);

alter table public.journal_discussions enable row level security;
alter table public.journal_replies enable row level security;

revoke all on public.journal_discussions, public.journal_replies from public, anon, authenticated;
grant select on public.journal_discussions to anon, authenticated;
grant select (id, entry_slug, author_name, body, status, created_at)
on public.journal_replies to anon, authenticated;
grant update (replies_open) on public.journal_discussions to authenticated;
grant update (status) on public.journal_replies to authenticated;

create policy "Anyone can read journal discussion settings"
on public.journal_discussions for select to anon, authenticated
using (true);

create policy "Anyone can read approved journal replies"
on public.journal_replies for select to anon, authenticated
using (status = 'approved');

create policy "Admins can read the journal reply queue"
on public.journal_replies for select to authenticated
using (exists (
  select 1 from public.profiles
  where user_id = (select auth.uid()) and role = 'admin'
));

create policy "Admins can moderate journal replies"
on public.journal_replies for update to authenticated
using (exists (
  select 1 from public.profiles
  where user_id = (select auth.uid()) and role = 'admin'
));

create policy "Admins can change journal discussion settings"
on public.journal_discussions for update to authenticated
using (exists (
  select 1 from public.profiles
  where user_id = (select auth.uid()) and role = 'admin'
));

-- Members submit through this function so identity, initial visibility, and
-- spam limits are enforced together without granting direct inserts.
create function public.submit_journal_reply(p_entry_slug text, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  member_id uuid;
  member_name text;
  reply_body text := regexp_replace(coalesce(p_body, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  select id, coalesce(nullif(btrim(display_name), ''), username, 'EverDraft member')
  into member_id, member_name
  from public.profiles
  where user_id = (select auth.uid());

  if member_id is null then
    raise exception 'journal_profile_required';
  end if;

  if char_length(reply_body) not between 1 and 2000 then
    raise exception 'journal_reply_length';
  end if;

  perform 1 from public.journal_discussions
  where entry_slug = p_entry_slug and replies_open
  for share;
  if not found then
    raise exception 'journal_replies_closed';
  end if;

  -- Serialize each member's submissions before checking the limits.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('journal:' || member_id::text, 0));
  if exists (
    select 1 from public.journal_replies
    where author_id = member_id and entry_slug = p_entry_slug and status = 'pending'
  ) then
    raise exception 'journal_reply_already_pending';
  end if;

  if (
    select count(*) from public.journal_replies
    where author_id = member_id and created_at >= now() - interval '1 hour'
  ) >= 5 then
    raise exception 'journal_reply_rate_limit';
  end if;

  insert into public.journal_replies (entry_slug, author_id, author_name, body)
  values (p_entry_slug, member_id, member_name, reply_body);
end;
$$;

revoke all on function public.submit_journal_reply(text, text) from public, anon, authenticated;
grant execute on function public.submit_journal_reply(text, text) to authenticated;

commit;
