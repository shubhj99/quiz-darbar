create schema darbar;
revoke all on schema darbar from public, anon, authenticated;

create table darbar.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  role text not null default 'player' check (role in ('player','editor','reviewer','organiser','admin'))
);
create table darbar.audit (
  id bigint generated always as identity primary key,
  actor uuid,
  entity uuid not null,
  action text not null,
  detail jsonb not null default '{}',
  at timestamptz not null default clock_timestamp()
);
create index audit_entity on darbar.audit(entity, at);
create table darbar.questions (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references darbar.profiles(id),
  state text not null default 'draft' check (state in ('draft','in review','approved','scheduled','published','archived')),
  revision integer not null default 1,
  reviewer uuid references darbar.profiles(id),
  created_at timestamptz not null default now()
);
create table darbar.versions (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references darbar.questions(id),
  revision integer not null,
  content jsonb not null,
  fingerprint text not null,
  unique (question_id, revision)
);
create index version_fingerprint on darbar.versions(fingerprint);
create table darbar.packs (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 100),
  theme text not null check (char_length(theme) between 1 and 80),
  owner uuid not null references darbar.profiles(id),
  created_at timestamptz not null default now()
);
create table darbar.pack_items (
  pack uuid references darbar.packs(id),
  position integer check (position between 1 and 100),
  version uuid not null references darbar.versions(id),
  primary key(pack, position),
  unique(pack, version)
);
create table darbar.rounds (
  id uuid primary key default gen_random_uuid(),
  pack uuid not null references darbar.packs(id),
  kind text not null check (kind in ('daily','practice','qualifier','league')),
  opens_at timestamptz not null,
  deadline timestamptz not null,
  reveal_at timestamptz not null,
  check (opens_at < deadline and deadline <= reveal_at)
);
create index rounds_window on darbar.rounds(kind, opens_at desc);
create table darbar.attempts (
  id uuid primary key default gen_random_uuid(),
  round uuid not null references darbar.rounds(id),
  player uuid not null references darbar.profiles(id),
  answers jsonb not null default '{}',
  draft_revision integer not null default 0,
  grade jsonb not null default '[]',
  score integer not null default 0,
  submitted_at timestamptz,
  unique(round, player)
);
create index attempts_player on darbar.attempts(player, submitted_at desc);
create table darbar.bookmarks (
  player uuid references darbar.profiles(id),
  version uuid references darbar.versions(id),
  primary key(player, version)
);
create table darbar.rate_counters (
  actor uuid not null,
  bucket text not null,
  minute timestamptz not null,
  calls integer not null default 1,
  primary key(actor, bucket, minute)
);
create table darbar.account_requests (
  player uuid primary key references darbar.profiles(id),
  requested_at timestamptz not null default now(),
  resolved_at timestamptz
);
alter table darbar.profiles enable row level security;
alter table darbar.audit enable row level security;
alter table darbar.questions enable row level security;
alter table darbar.versions enable row level security;
alter table darbar.packs enable row level security;
alter table darbar.pack_items enable row level security;
alter table darbar.rounds enable row level security;
alter table darbar.attempts enable row level security;
alter table darbar.bookmarks enable row level security;
alter table darbar.rate_counters enable row level security;
alter table darbar.account_requests enable row level security;

create function darbar.audit_event(entity uuid, action text, detail jsonb default '{}') returns void
language sql set search_path = pg_catalog, darbar
as $$ insert into audit(actor, entity, action, detail) values (auth.uid(), $1, $2, $3) $$;

create function darbar.require_role(roles text[]) returns darbar.profiles
language plpgsql stable set search_path = pg_catalog, darbar as $$
declare who profiles;
begin
  select * into who from profiles where id = auth.uid();
  if who.id is null or not who.role = any(roles) then
    raise exception 'This action requires an authorised pilot account' using errcode = '42501';
  end if;
  return who;
end $$;

create function darbar.rate_limit(actor uuid, bucket text, maximum integer) returns void
language plpgsql set search_path = pg_catalog, darbar as $$
declare count_now integer;
begin
  insert into rate_counters(actor,bucket,minute) values ($1,$2,date_trunc('minute',clock_timestamp()))
  on conflict on constraint rate_counters_pkey do update set calls = rate_counters.calls + 1 returning calls into count_now;
  if count_now > maximum then raise exception 'Too many requests. Try again in a minute'; end if;
end $$;

create function darbar.normalise(answer text) returns text
language sql immutable set search_path=pg_catalog
as $$ select trim(regexp_replace(lower(normalize(coalesce($1,''), NFC)), '[[:punct:][:space:]]+', ' ', 'g')) $$;

create function darbar.valid_question(c jsonb) returns boolean
language plpgsql immutable set search_path = pg_catalog, darbar as $$
declare part jsonb; source jsonb;
begin
  if jsonb_typeof(c) is distinct from 'object' or length(c::text) > 30000
    or coalesce(length(c->>'prompt'),0) not between 20 and 2200
    or coalesce(length(c->>'category'),0) not between 1 and 80
    or coalesce(c->>'difficulty','') not in ('intermediate','hard','open')
    or coalesce(length(c->>'reveal'),0) not between 10 and 2200
    or jsonb_typeof(c->'parts') is distinct from 'array'
    or jsonb_typeof(c->'sources') is distinct from 'array' then return false; end if;
  if jsonb_array_length(c->'parts') not between 1 and 6 or jsonb_array_length(c->'sources') > 10 then return false; end if;
  for part in select value from jsonb_array_elements(c->'parts') loop
    if coalesce(length(part->>'label'),0) not between 1 and 140
      or coalesce(length(part->>'answer'),0) not between 1 and 200
      or coalesce(part->>'points','') !~ '^(10|[1-9])$'
      or jsonb_typeof(part->'aliases') is distinct from 'array'
      or jsonb_typeof(part->'wrong') is distinct from 'array'
      then return false; end if;
    if jsonb_array_length(part->'aliases') > 30 or jsonb_array_length(part->'wrong') > 30
      or exists(select 1 from jsonb_array_elements((part->'aliases') || (part->'wrong')) a
                where jsonb_typeof(a) <> 'string' or length(a #>> '{}') not between 1 and 200)
      then return false; end if;
  end loop;
  for source in select value from jsonb_array_elements(c->'sources') loop
    if coalesce(source->>'url','') !~ '^https://[^[:space:]]+$'
      or coalesce(length(source->>'note'),0) not between 3 and 1200 then return false; end if;
  end loop;
  return true;
end $$;

create function darbar.question_card(v uuid, reveal boolean) returns jsonb
language sql stable set search_path = pg_catalog, darbar
as $$
  select jsonb_build_object('id',id,'prompt',content->'prompt','category',content->'category','difficulty',content->'difficulty',
    'parts',(select jsonb_agg(case when $2 then part else part - array['answer','aliases','wrong'] end order by pos)
      from jsonb_array_elements(content->'parts') with ordinality as p(part,pos)))
    || case when $2 then jsonb_build_object('reveal',content->'reveal','sources',content->'sources') else '{}'::jsonb end
  from versions where id = $1
$$;

create function darbar.valid_answers(data jsonb) returns boolean
language plpgsql immutable set search_path = pg_catalog, darbar as $$
begin
  if jsonb_typeof(data) is distinct from 'object' or length(data::text)>60000 then return false; end if;
  return not exists (
    select 1 from jsonb_each(data) q
    where length(q.key) > 40 or case when jsonb_typeof(q.value) <> 'array' then true else
      jsonb_array_length(q.value)>6 or exists (
        select 1 from jsonb_array_elements(q.value) a where jsonb_typeof(a)<>'string' or char_length(a #>> '{}')>500
      ) end
  );
end $$;

create function darbar.grade_question(v uuid, data jsonb) returns jsonb
language sql stable set search_path = pg_catalog, darbar as $$
  select jsonb_agg(jsonb_build_object('version',v,'part',pos-1,'given',coalesce(data->>(pos::int-1),''),
    'max',(part->>'points')::int,'points',case when match then (part->>'points')::int else 0 end,
    'review',answer <> '' and not match and not known_wrong) order by pos)
  from versions
  cross join lateral jsonb_array_elements(content->'parts') with ordinality as p(part,pos)
  cross join lateral (select normalise(data->>(pos::int-1)) as answer) n
  cross join lateral (
    select answer <> '' and
      (normalise(part->>'answer')=answer or exists(select 1 from jsonb_array_elements_text(part->'aliases') a where normalise(a)=answer)) as match,
      exists(select 1 from jsonb_array_elements_text(part->'wrong') a where normalise(a)=answer) as known_wrong
  ) matched
  where id = v
$$;

create function darbar.score(grade jsonb) returns integer
language sql immutable set search_path=pg_catalog
as $$ select coalesce(sum((value->>'points')::int),0)::int from jsonb_array_elements(grade) $$;

create function darbar.round_allowed(r darbar.rounds, player uuid) returns boolean
language sql stable set search_path=pg_catalog
as $$ select r.kind in ('daily','practice') $$;

create function darbar.round_state(round_id uuid, player_id uuid) returns jsonb
language plpgsql set search_path = pg_catalog, darbar as $$
declare r rounds; a attempts; p packs; instant timestamptz:=clock_timestamp(); visible boolean; revealed boolean;
begin
  select * into r from rounds where id=round_id;
  if r.id is null or not round_allowed(r, player_id) then raise exception 'Round unavailable' using errcode='42501'; end if;
  select * into p from packs where id=r.pack;
  select * into a from attempts where round=r.id and player=player_id;
  visible := instant >= r.opens_at;
  revealed := visible and (case when r.kind='practice' then a.submitted_at is not null else instant >= r.reveal_at end);
  return jsonb_build_object('id',r.id,'title',p.title,'theme',p.theme,'kind',r.kind,'serverTime',instant,
    'opensAt',r.opens_at,'deadline',r.deadline,'revealAt',r.reveal_at,'revealed',revealed,
    'phase',case when not visible then 'scheduled' when revealed then 'revealed'
      when instant >= r.deadline then 'locked' else 'open' end,
    'questions',case when visible then coalesce((select jsonb_agg(question_card(version,revealed) order by position)
      from pack_items where pack=r.pack),'[]') else '[]'::jsonb end,
    'answers',coalesce(a.answers,'{}'),'draftRevision',coalesce(a.draft_revision,0),
    'receipt',case when a.submitted_at is not null then a.id end,'submittedAt',a.submitted_at,
    'grade',case when revealed then a.grade end,'score',case when revealed then a.score end,
    'bookmarks',coalesce((select jsonb_agg(b.version) from bookmarks b join pack_items pi on pi.version=b.version
      where b.player=player_id and pi.pack=r.pack),'[]'));
end $$;

create function darbar.save_attempt(round_id uuid, player_id uuid, data jsonb, revision integer, submit boolean)
returns jsonb language plpgsql set search_path=pg_catalog, darbar as $$
declare r rounds; a attempts; marks jsonb; instant timestamptz;
begin
  if not valid_answers(data) or revision is null or revision < 0 then raise exception 'Invalid answers'; end if;
  select * into r from rounds where id=round_id;
  if r.id is null or not round_allowed(r,player_id) then raise exception 'Round unavailable' using errcode='42501'; end if;
  insert into attempts(round,player) values(r.id,player_id) on conflict (round,player) do nothing;
  select * into a from attempts where round=r.id and player=player_id for update;
  if a.submitted_at is not null then return round_state(r.id,player_id); end if;
  instant:=clock_timestamp();
  if instant < r.opens_at then raise exception 'Round has not opened'; end if;
  if instant >= r.deadline then raise exception 'Late: the round deadline has passed'; end if;
  if revision <> a.draft_revision then raise exception 'Draft conflict: refresh to load the saved answers'; end if;
  if exists(select 1 from jsonb_each(data) d where not exists(
    select 1 from pack_items pi join versions v on v.id=pi.version where pi.pack=r.pack
      and d.key=v.id::text and jsonb_array_length(d.value)<=jsonb_array_length(v.content->'parts')))
    then raise exception 'Answers must belong to this round'; end if;
  if submit then
    select coalesce(jsonb_agg(mark order by pi.position,(mark->>'part')::int),'[]') into marks
      from pack_items pi cross join lateral jsonb_array_elements(grade_question(pi.version,data->pi.version::text)) mark
      where pi.pack=r.pack;
    update attempts set answers=data,draft_revision=draft_revision+1,grade=marks,score=darbar.score(marks),
      submitted_at=instant where id=a.id;
    perform audit_event(a.id,'submit');
  else
    update attempts set answers=data,draft_revision=draft_revision+1 where id=a.id;
  end if;
  return round_state(r.id,player_id);
end $$;

create function darbar.create_pack(who darbar.profiles, title text, theme text, items jsonb) returns uuid
language plpgsql set search_path = pg_catalog, darbar as $$
declare pack_id uuid; version_id uuid; pos bigint;
begin
  if jsonb_typeof(items) is distinct from 'array' then raise exception 'Select approved questions'; end if;
  if jsonb_array_length(items) not between 1 and 100 then raise exception 'Select one to 100 questions'; end if;
  insert into packs(title,theme,owner) values(trim(title),trim(theme),who.id) returning id into pack_id;
  for version_id,pos in select value::uuid,ordinality from jsonb_array_elements_text(items) with ordinality loop
    perform 1 from versions v join questions q on q.id=v.question_id where v.id=version_id
      and q.revision=v.revision and q.state in ('approved','scheduled','published') for share of q;
    if not found then raise exception 'A selected question needs approval'; end if;
    insert into pack_items values(pack_id,pos,version_id);
  end loop;
  perform audit_event(pack_id,'pack.created');
  return pack_id;
end $$;

create function darbar.guard_pack_exposure(pack_id uuid, upcoming_open timestamptz, upcoming_reveal timestamptz, mode text)
returns void language plpgsql set search_path=pg_catalog,darbar as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('quiz-darbar-competitive-inventory',0));
  if exists (
    select 1 from pack_items up join versions uv on uv.id=up.version
    join versions prior on prior.fingerprint=uv.fingerprint
    join pack_items pi on pi.version=prior.id join rounds r on r.pack=pi.pack
    where up.pack=pack_id and (
      (mode='practice' and r.kind<>'practice' and r.reveal_at>upcoming_open) or
      (mode not in ('practice','live') and (r.kind<>'practice' or r.opens_at<upcoming_reveal)) or
      (mode='live' and r.kind<>'practice' and r.reveal_at>clock_timestamp())
    )
  ) then raise exception 'A question in this pack is exposed or reserved for a ranked round'; end if;
  if mode not in ('practice','live') and exists (
    select 1 from pack_items up join versions uv on uv.id=up.version
    join versions prior on prior.fingerprint=uv.fingerprint
    join pack_items pi on pi.version=prior.id join rooms r on r.pack=pi.pack
    where up.pack=pack_id
  ) then raise exception 'A question in this pack has been used or reserved for a live room'; end if;
end $$;

create function darbar.editorial(who darbar.profiles, action text, data jsonb) returns jsonb
language plpgsql set search_path = pg_catalog, darbar as $$
declare q questions; v versions; c jsonb:=data->'content'; target text:=data->>'state'; f text; affected uuid; pack_id uuid;
begin
  if who.role not in ('editor','reviewer','admin') then raise exception 'Editorial access required' using errcode='42501'; end if;
  case action
  when 'bank' then
    return jsonb_build_object('questions',coalesce((select jsonb_agg(to_jsonb(x)) from (
      select q1.id,q1.state,q1.revision,q1.created_by,q1.reviewer,v1.id as version,v1.content,
        exists(select 1 from versions other where other.fingerprint=v1.fingerprint and other.question_id<>q1.id) as duplicate
      from questions q1 join versions v1 on q1.id=v1.question_id and q1.revision=v1.revision
      where (data->>'before' is null or q1.id>(data->>'before')::uuid) order by q1.id limit 100
    ) x),'[]'),'packs',coalesce((select jsonb_agg(to_jsonb(x)) from (select id,title,theme from packs order by created_at desc limit 100) x),'[]'));
  when 'question.save' then
    if who.role not in ('editor','admin') then raise exception 'Editor access required' using errcode='42501'; end if;
    if not valid_question(c) then raise exception 'Invalid question, parts, or evidence notes'; end if;
    f:=md5(normalise(c->>'prompt'));
    if data->>'id' is null then
      insert into questions(created_by) values(who.id) returning * into q;
    else
      select * into q from questions where id=(data->>'id')::uuid for update;
      if q.id is null or q.revision is distinct from (data->>'revision')::int then raise exception 'Question changed. Reload it before editing'; end if;
      if q.state='archived' then raise exception 'Archived questions are read-only'; end if;
      update questions set revision=revision+1,state='draft',reviewer=null where id=q.id returning * into q;
    end if;
    insert into versions(question_id,revision,content,fingerprint) values(q.id,q.revision,c,f) returning * into v;
    perform audit_event(q.id,'question.version',jsonb_build_object('version',v.id,'revision',q.revision));
    return jsonb_build_object('id',q.id,'version',v.id,'revision',q.revision,'duplicate',exists(
      select 1 from versions where fingerprint=f and question_id<>q.id));
  when 'question.transition' then
    select * into q from questions where id=(data->>'id')::uuid for update;
    if q.id is null or q.revision is distinct from (data->>'revision')::int then raise exception 'Question changed'; end if;
    select * into v from versions where question_id=q.id and revision=q.revision;
    if q.state='draft' and target='in review' and who.role in ('editor','admin') then null;
    elsif q.state='in review' and target='approved' and who.role in ('reviewer','admin')
      and data->>'checked'='true' and jsonb_array_length(v.content->'sources')>0 then null;
    elsif q.state in ('approved','published','scheduled','draft','in review') and target='archived' and who.role='admin' then null;
    else raise exception 'This transition requires the appropriate role and verified evidence'; end if;
    update questions set state=target,reviewer=case when target='approved' then who.id else reviewer end where id=q.id;
    perform audit_event(q.id,'question.'||target,jsonb_build_object('version',v.id));
    return jsonb_build_object('state',target);
  when 'pack.create' then
    if who.role not in ('editor','admin') then raise exception 'Editor access required' using errcode='42501'; end if;
    return jsonb_build_object('id',create_pack(who,data->>'title',data->>'theme',data->'versions'));
  when 'round.schedule' then
    if who.role not in ('editor','admin') then raise exception 'Editor access required' using errcode='42501'; end if;
    target:=data->>'kind'; pack_id:=(data->>'pack')::uuid;
    if target is null or target not in ('daily','practice') then raise exception 'Invalid round kind'; end if;
    if target='daily' and (select count(*) from pack_items where pack=pack_id)<>5 then raise exception 'Daily Five requires exactly five questions'; end if;
    if not exists(select 1 from packs where id=pack_id and (owner=who.id or who.role='admin')) then raise exception 'Pack unavailable'; end if;
    perform guard_pack_exposure(pack_id,(data->>'opensAt')::timestamptz,(data->>'revealAt')::timestamptz,target);
    insert into rounds(pack,kind,opens_at,deadline,reveal_at)
      values(pack_id,target,(data->>'opensAt')::timestamptz,(data->>'deadline')::timestamptz,(data->>'revealAt')::timestamptz)
      returning id into affected;
    update questions q1 set state=case when target='practice' then 'published' else 'scheduled' end
      from versions v1 join pack_items pi on v1.id=pi.version where pi.pack=pack_id and q1.id=v1.question_id
      and q1.revision=v1.revision and q1.state in ('approved','scheduled');
    perform audit_event(affected,'round.scheduled');
    return jsonb_build_object('id',affected);
  else raise exception 'Unknown editorial action';
  end case;
end $$;

create function darbar.play(who darbar.profiles, action text, data jsonb) returns jsonb
language plpgsql set search_path=pg_catalog,darbar as $$
declare r rounds; v uuid; state jsonb;
begin
  case action
  when 'home' then
    return coalesce((select jsonb_agg(to_jsonb(x)) from (
      select r1.id,r1.kind,r1.opens_at,r1.deadline,r1.reveal_at,p.title,p.theme,
        (select count(*) from pack_items where pack=p.id) as count,
        (select jsonb_agg(distinct ve.content->>'difficulty') from pack_items pi join versions ve on ve.id=pi.version where pi.pack=p.id) as difficulties
      from rounds r1 join packs p on p.id=r1.pack where round_allowed(r1,who.id)
        and r1.deadline > clock_timestamp() - interval '14 days'
      order by r1.opens_at desc limit 100
    ) x),'[]');
  when 'round.get' then return round_state((data->>'id')::uuid,who.id);
  when 'round.draft','round.submit' then
    return save_attempt((data->>'id')::uuid,who.id,data->'answers',(data->>'revision')::int,action='round.submit');
  when 'bookmark' then
    v:=(data->>'version')::uuid;
    state:=round_state((data->>'id')::uuid,who.id);
    if state->>'revealed' <> 'true' or not exists(select 1 from jsonb_array_elements(state->'questions') q where q->>'id'=v::text)
      then raise exception 'Bookmark a revealed question first'; end if;
    if data->>'saved'='true' then insert into bookmarks values(who.id,v) on conflict do nothing;
    else delete from bookmarks where player=who.id and version=v; end if;
    return jsonb_build_object('saved',data->>'saved'='true');
  when 'history' then
    return jsonb_build_object('attempts',coalesce((select jsonb_agg(to_jsonb(x)) from (
      select a.id as receipt,a.round,a.submitted_at,p.title,r1.kind,
        case when r1.kind='practice' or clock_timestamp()>=r1.reveal_at then a.score end
      from attempts a join rounds r1 on r1.id=a.round join packs p on p.id=r1.pack
      where a.player=who.id and a.submitted_at is not null order by a.submitted_at desc limit 100
    ) x),'[]'),'bookmarks',coalesce((select jsonb_agg(question_card(version,true)) from
      (select version from bookmarks where player=who.id order by version limit 100) b),'[]'));
  when 'account.delete' then
    insert into account_requests(player) values(who.id) on conflict (player) do update set requested_at=now(),resolved_at=null;
    perform audit_event(who.id,'account.deletion_requested');
    return jsonb_build_object('requested',true);
  when 'account.export' then
    return jsonb_build_object('profile',to_jsonb(who),'attempts',coalesce((select jsonb_agg(to_jsonb(x)) from (
      select id,round,answers,submitted_at,draft_revision from attempts a where a.player=who.id) x),'[]'),
      'bookmarks',coalesce((select jsonb_agg(version) from bookmarks where player=who.id),'[]'));
  else raise exception 'Unknown player action';
  end case;
end $$;

create function public.quiz_darbar(action text, data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=pg_catalog,darbar as $$
declare who profiles;
begin
  if length(action)>80 or jsonb_typeof(data) is distinct from 'object' or length(data::text)>220000 then raise exception 'Invalid request'; end if;
  who:=require_role(array['player','editor','reviewer','organiser','admin']);
  if action='me' then return to_jsonb(who); end if;
  if action not in ('live.get','home','round.get') then perform rate_limit(who.id,'api',120); end if;
  if action='bank' or action like 'question.%' or action='pack.create' or action='round.schedule'
    then return editorial(who,action,data); end if;
  return play(who,action,data);
end $$;
revoke all on function public.quiz_darbar(text,jsonb) from public,anon,authenticated;
grant execute on function public.quiz_darbar(text,jsonb) to authenticated;
