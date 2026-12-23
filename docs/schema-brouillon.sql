-- BROUILLON À VALIDER : pas encore une migration.
-- Tout texte sensible est chiffré par le serveur avant d'arriver ici.
-- Le type "ciphertext" fait refuser par la base un texte envoyé en clair.

create schema internal;
revoke all on schema internal from public;
grant usage on schema internal to authenticated;

create domain public.ciphertext as text
  check (value ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$');

-- ============ 1. ESPACE PRIVÉ (user_id = seule personne autorisée) ============

create table public.profiles (
  user_id uuid primary key references auth.users on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  theme text not null default 'system' check (theme in ('system','light','dark')),
  email_notifications boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  purpose text not null check (purpose in ('sensitive_data','ai_text','ai_memory','dictation')),
  text_version text not null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz
);

-- Un dépôt libre ou une séance guidée individuelle
create table public.entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  mode text not null default 'free' check (mode in ('free','guided')),
  created_at timestamptz not null default now(),
  unique (id, user_id)
);

create table public.entry_messages (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null,
  user_id uuid not null,
  role text not null check (role in ('user','assistant')),
  body public.ciphertext not null,
  created_at timestamptz not null default now(),
  foreign key (entry_id, user_id) references public.entries (id, user_id) on delete cascade
);

-- Mémoire de l'IA entre les séances : lisible, modifiable, effaçable
create table public.ai_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  kind text not null check (kind in ('goal','context','to_revisit','trying')),
  body public.ciphertext not null,
  created_at timestamptz not null default now()
);

create table public.recaps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  entry_id uuid not null,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (entry_id, user_id) references public.entries (id, user_id) on delete cascade
);

-- Une ligne par élément : c'est ce qui permet le partage élément par élément
create table public.recap_items (
  id uuid primary key default gen_random_uuid(),
  recap_id uuid not null,
  user_id uuid not null,
  section text not null check (section in
    ('facts','feelings','needs','going_well','my_part','unclear','for_session')),
  position smallint not null default 0,
  body public.ciphertext not null,
  foreign key (recap_id, user_id) references public.recaps (id, user_id) on delete cascade
);

create table public.reformulations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  original public.ciphertext not null,
  result public.ciphertext not null,
  created_at timestamptz not null default now()
);

create table public.themes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  label public.ciphertext not null,
  is_positive boolean not null default false,
  unique (id, user_id)
);

create table public.entry_themes (
  entry_id uuid not null,
  theme_id uuid not null,
  user_id uuid not null,
  primary key (entry_id, theme_id),
  foreign key (entry_id, user_id) references public.entries (id, user_id) on delete cascade,
  foreign key (theme_id, user_id) references public.themes (id, user_id) on delete cascade
);

-- Séances avec un·e professionnel·le : privées, car une séance individuelle doit pouvoir le rester
create table public.therapy_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  kind text not null default 'couple' check (kind in ('couple','individual')),
  scheduled_at timestamptz,
  unique (id, user_id)
);

create table public.session_points (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  user_id uuid not null,
  position smallint not null check (position between 1 and 3), -- 3 points maximum
  body public.ciphertext not null,
  unique (session_id, position),
  foreign key (session_id, user_id) references public.therapy_sessions (id, user_id) on delete cascade
);

create table public.session_notes (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  user_id uuid not null,
  kind text not null check (kind in ('takeaway','try')),
  body public.ciphertext not null,
  foreign key (session_id, user_id) references public.therapy_sessions (id, user_id) on delete cascade
);

-- Lien « élément privé -> copie partagée ». N'existe que côté privé.
create table public.share_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  source_kind text not null,
  source_id uuid not null,
  target_kind text not null,
  target_id uuid not null,
  created_at timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['profiles','consents','entries','entry_messages','ai_notes','recaps',
    'recap_items','reformulations','themes','entry_themes','therapy_sessions','session_points',
    'session_notes','share_links'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy owner_only on public.%I for all to authenticated
      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- ============ 2. COUPLE ============

create table public.couples (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  closed_at timestamptz  -- jamais « fermé par qui »
);

create table public.couple_members (
  couple_id uuid not null references public.couples on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  slot smallint not null check (slot in (1,2)), -- deux personnes maximum
  display_name text not null check (char_length(display_name) between 1 and 40),
  left_at timestamptz,
  primary key (couple_id, user_id),
  unique (couple_id, slot)
);
create unique index one_active_couple on public.couple_members (user_id) where left_at is null;

create table public.couple_invites (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz
);

create function internal.is_active_member(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.couple_members m
    where m.couple_id = c and m.user_id = auth.uid() and m.left_at is null)
$$;

create function internal.is_member(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.couple_members m
    where m.couple_id = c and m.user_id = auth.uid())
$$;

-- ============ 3. ESPACE COMMUN (author_id = seule personne qui modifie) ============

create table public.topics (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples on delete cascade,
  author_id uuid not null references auth.users on delete cascade,
  body public.ciphertext not null,
  done boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.agreements (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples on delete cascade,
  author_id uuid not null references auth.users on delete cascade,
  body public.ciphertext not null,
  review_on date not null,
  created_at timestamptz not null default now(),
  unique (id, couple_id)
);

-- Accord « pris » = l'autre personne a accepté. Pas de statut « refusé ».
create table public.agreement_acceptances (
  agreement_id uuid not null,
  couple_id uuid not null,
  author_id uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  primary key (agreement_id, author_id),
  foreign key (agreement_id, couple_id) references public.agreements (id, couple_id) on delete cascade
);

create table public.agreement_reviews (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null,
  couple_id uuid not null,
  author_id uuid not null references auth.users on delete cascade,
  outcome text not null check (outcome in ('keep','adjust','stop')),
  body public.ciphertext,
  created_at timestamptz not null default now(),
  foreign key (agreement_id, couple_id) references public.agreements (id, couple_id) on delete cascade
);

create table public.pause_words (
  couple_id uuid primary key references public.couples on delete cascade,
  author_id uuid not null references auth.users on delete cascade,
  body public.ciphertext not null,
  default_minutes smallint not null default 30 check (default_minutes between 5 and 1440)
);

create table public.pauses (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples on delete cascade,
  author_id uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  resume_at timestamptz not null,
  check (resume_at > created_at and resume_at <= created_at + interval '24 hours')
);

create table public.gratitudes (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples on delete cascade,
  author_id uuid not null references auth.users on delete cascade,
  body public.ciphertext not null,
  created_at timestamptz not null default now()
);

-- Séance guidée à deux
create table public.joint_sessions (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples on delete cascade,
  author_id uuid not null references auth.users on delete cascade,
  goal public.ciphertext not null,
  created_at timestamptz not null default now(),
  unique (id, couple_id)
);

-- Accord de chaque personne, redemandé à chaque séance. Le retirer arrête la séance.
create table public.joint_consents (
  session_id uuid not null,
  couple_id uuid not null,
  author_id uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  primary key (session_id, author_id),
  foreign key (session_id, couple_id) references public.joint_sessions (id, couple_id) on delete cascade
);

-- author_id null = message de l'IA, que seul le serveur peut écrire
create table public.joint_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  couple_id uuid not null,
  author_id uuid references auth.users on delete cascade,
  body public.ciphertext not null,
  created_at timestamptz not null default now(),
  foreign key (session_id, couple_id) references public.joint_sessions (id, couple_id) on delete cascade
);

create function internal.joint_session_open(s uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select count(*) = 2 from public.joint_consents where session_id = s
$$;

do $$ declare t text; begin
  foreach t in array array['topics','agreements','agreement_acceptances','agreement_reviews',
    'pause_words','pauses','gratitudes','joint_sessions','joint_consents','joint_messages'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, delete on public.%I to authenticated', t);
    -- Espace fermé : chacun ne voit plus que ce qu'il ou elle a écrit
    execute format('create policy read_shared on public.%I for select to authenticated
      using (author_id = (select auth.uid()) or internal.is_active_member(couple_id))', t);
    execute format('create policy write_own on public.%I for insert to authenticated
      with check (author_id = (select auth.uid()) and internal.is_active_member(couple_id))', t);
    execute format('create policy edit_own on public.%I for update to authenticated
      using (author_id = (select auth.uid()) and internal.is_active_member(couple_id))
      with check (author_id = (select auth.uid()) and internal.is_active_member(couple_id))', t);
    execute format('create policy delete_own on public.%I for delete to authenticated
      using (author_id = (select auth.uid()))', t);
  end loop;
end $$;

-- Règle supplémentaire : aucun message à deux sans les deux accords
create policy both_consented on public.joint_messages as restrictive for insert to authenticated
  with check (internal.joint_session_open(session_id));

-- Droits par colonne : auteur, couple et dates ne sont pas falsifiables
grant insert (couple_id, author_id, body) on public.topics, public.gratitudes to authenticated;
grant insert (couple_id, author_id, body, review_on) on public.agreements to authenticated;
grant insert (agreement_id, couple_id, author_id) on public.agreement_acceptances to authenticated;
grant insert (agreement_id, couple_id, author_id, outcome, body) on public.agreement_reviews to authenticated;
grant insert (couple_id, author_id, body, default_minutes) on public.pause_words to authenticated;
grant insert (couple_id, author_id, resume_at) on public.pauses to authenticated;
grant insert (couple_id, author_id, goal) on public.joint_sessions to authenticated;
grant insert (session_id, couple_id, author_id) on public.joint_consents to authenticated;
grant insert (session_id, couple_id, author_id, body) on public.joint_messages to authenticated;
grant update (body, done) on public.topics to authenticated;
grant update (body, review_on) on public.agreements to authenticated;
grant update (body, default_minutes) on public.pause_words to authenticated;
grant update (resume_at) on public.pauses to authenticated;
grant update (body) on public.gratitudes to authenticated;

-- Modifier un accord annule l'acceptation précédente
create function internal.reset_acceptance() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.agreement_acceptances where agreement_id = new.id;
  return new;
end $$;
create trigger agreement_changed after update of body, review_on on public.agreements
  for each row execute function internal.reset_acceptance();

-- ============ 4. ENTRER ET SORTIR DU COUPLE (uniquement par ces fonctions) ============

alter table public.couples enable row level security;
alter table public.couple_members enable row level security;
alter table public.couple_invites enable row level security; -- aucune policy : inaccessible
revoke all on public.couples, public.couple_members, public.couple_invites from anon, authenticated;
grant select on public.couples, public.couple_members to authenticated;
grant update (display_name) on public.couple_members to authenticated;

create policy member_reads on public.couples for select to authenticated
  using (internal.is_member(id));
create policy member_reads on public.couple_members for select to authenticated
  using (user_id = (select auth.uid()) or internal.is_active_member(couple_id));
create policy own_name on public.couple_members for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create function internal.close_couple(c uuid) returns void
language sql security definer set search_path = '' as $$
  update public.couples set closed_at = now() where id = c and closed_at is null;
  update public.couple_members set left_at = now() where couple_id = c and left_at is null;
  delete from public.couple_invites where couple_id = c;
$$;

create function public.create_invite(p_token_hash text, p_display_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid;
begin
  if auth.uid() is null then raise exception 'not_allowed'; end if;
  select couple_id into c from public.couple_members where user_id = auth.uid() and left_at is null;
  if c is null then
    insert into public.couples default values returning id into c;
    insert into public.couple_members (couple_id, user_id, slot, display_name)
      values (c, auth.uid(), 1, p_display_name);
  elsif (select count(*) from public.couple_members where couple_id = c) > 1 then
    raise exception 'not_allowed';
  end if;
  delete from public.couple_invites where couple_id = c;
  insert into public.couple_invites (couple_id, token_hash) values (c, p_token_hash);
  return c;
end $$;

create function public.accept_invite(p_token_hash text, p_display_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid; mine uuid;
begin
  if auth.uid() is null then raise exception 'invalid_invite'; end if;
  select couple_id into c from public.couple_invites
    where token_hash = p_token_hash and used_at is null and expires_at > now() for update;
  select couple_id into mine from public.couple_members where user_id = auth.uid() and left_at is null;
  -- Même message dans tous les cas, pour ne rien révéler
  if c is null or c = mine
     or (select count(*) from public.couple_members where couple_id = mine) > 1 then
    raise exception 'invalid_invite';
  end if;
  if mine is not null then perform internal.close_couple(mine); end if;
  insert into public.couple_members (couple_id, user_id, slot, display_name)
    values (c, auth.uid(), 2, p_display_name);
  update public.couple_invites set used_at = now() where couple_id = c;
  return c;
end $$;

create function public.leave_couple() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform internal.close_couple(couple_id) from public.couple_members
    where user_id = auth.uid() and left_at is null;
end $$;

-- Compte supprimé : l'espace se ferme exactement comme pour un départ
create function internal.member_deleted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform internal.close_couple(old.couple_id);
  delete from public.couples c where c.id = old.couple_id
    and not exists (select 1 from public.couple_members m where m.couple_id = c.id);
  return null;
end $$;
create trigger member_deleted after delete on public.couple_members
  for each row execute function internal.member_deleted();

-- ============ 5. TABLES DU SERVEUR (aucun accès depuis l'application) ============

create table public.data_keys (      -- clé de chaque personne ou couple, elle-même chiffrée
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users on delete cascade,
  couple_id uuid unique references public.couples on delete cascade,
  wrapped_key text not null,
  check (num_nonnulls(user_id, couple_id) = 1)
);
create table public.lock_codes (
  user_id uuid primary key references auth.users on delete cascade,
  code_hash text not null,
  failed_attempts smallint not null default 0,
  locked_until timestamptz
);
create table public.safety_states (  -- ni motif ni extrait, pour limiter les traces
  user_id uuid primary key references auth.users on delete cascade,
  joint_suggestions_off boolean not null default true
);
alter table public.data_keys enable row level security;
alter table public.lock_codes enable row level security;
alter table public.safety_states enable row level security;
revoke all on public.data_keys, public.lock_codes, public.safety_states from anon, authenticated;

revoke execute on all functions in schema public, internal from public, anon, authenticated;
grant execute on function internal.is_active_member(uuid), internal.is_member(uuid),
  internal.joint_session_open(uuid) to authenticated;
grant execute on function public.create_invite(text, text), public.accept_invite(text, text),
  public.leave_couple() to authenticated;
