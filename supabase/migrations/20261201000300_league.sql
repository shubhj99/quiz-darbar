create table darbar.seasons (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references darbar.profiles(id),
  title text not null check(length(title) between 1 and 100),
  starts timestamptz not null,
  ends timestamptz not null check(ends>starts and ends<=starts+interval '16 weeks'),
  state text not null default 'draft' check(state in ('draft','active','final','archived')),
  paid boolean not null default false,
  payment_mode text not null default 'test' check(payment_mode in ('test','live')),
  price integer not null default 39900 check(price between 100 and 10000000),
  open_registration boolean not null default false,
  presence_points integer not null default 0 check (presence_points between 0 and 50),
  absence_points integer not null default 0 check (absence_points between -50 and 0),
  tiebreak text not null default 'shared' check(tiebreak in ('shared','participation')),
  promotion integer not null default 1 check(promotion between 0 and 10),
  relegation integer not null default 0 check(relegation between 0 and 10),
  appeal_hours integer not null default 24 check(appeal_hours between 1 and 168)
);
create table darbar.season_rounds (
  round uuid primary key references darbar.rounds(id),
  season uuid not null references darbar.seasons(id)
);
create index season_round_lookup on darbar.season_rounds(season);
create table darbar.enrolments (
  season uuid references darbar.seasons(id),
  player uuid references darbar.profiles(id),
  division text not null check(division in ('intermediate','open')),
  primary key(season,player)
);
create table darbar.passes (
  season uuid references darbar.seasons(id),
  player uuid references darbar.profiles(id),
  type text not null check(type in ('complimentary','razorpay')),
  granted_at timestamptz not null default now(),
  primary key(season,player,type)
);
create table darbar.appeals (
  id uuid primary key default gen_random_uuid(),
  attempt uuid not null references darbar.attempts(id),
  version uuid not null references darbar.versions(id),
  part integer not null check(part between 0 and 5),
  argument text not null check(length(argument) between 5 and 1000),
  opened_at timestamptz not null default now(),
  reviewer uuid references darbar.profiles(id),
  decision text,
  awarded integer,
  decided_at timestamptz,
  unique(attempt,version,part)
);
create table darbar.appeal_suggestions (
  appeal uuid primary key references darbar.appeals(id),
  job uuid not null references darbar.ai_jobs(id),
  points integer not null check(points between 0 and 10),
  reason text not null check(length(reason) between 5 and 1000),
  certainty text not null check(certainty in ('low','medium','high'))
);
alter table darbar.seasons enable row level security;
alter table darbar.season_rounds enable row level security;
alter table darbar.enrolments enable row level security;
alter table darbar.passes enable row level security;
alter table darbar.appeals enable row level security;
alter table darbar.appeal_suggestions enable row level security;

create or replace function darbar.round_allowed(r darbar.rounds, player uuid) returns boolean
language sql stable set search_path=pg_catalog,darbar
as $$
  select r.kind in ('daily','practice') or exists(
    select 1 from season_rounds sr join seasons s on s.id=sr.season
    join enrolments e on e.season=s.id and e.player=$2
    where sr.round=r.id and s.state in ('active','final','archived') and
      (not s.paid or exists(select 1 from passes p where p.season=s.id and p.player=$2))
  )
$$;

create function darbar.standings(season_id uuid, presence integer, absence integer, tiebreak text, promote integer, relegate integer) returns jsonb
language sql set search_path=pg_catalog,darbar as $$
  with eligible as (
    select e.player,p.name,e.division from enrolments e
    join profiles p on p.id=e.player
    join seasons s on s.id=e.season
    where e.season=$1 and (not s.paid or exists(select 1 from passes pa where pa.season=e.season and pa.player=e.player))
  ), visible as (
    select r.id from season_rounds sr join rounds r on r.id=sr.round
    where sr.season=$1 and r.kind='league' and clock_timestamp()>=r.reveal_at
  ), point_totals as (
    select e.player,e.name,e.division,coalesce(sum(case when v.id is null then 0 when a.submitted_at is null then $3 else a.score+$2 end),0) as points,
      count(a.submitted_at) as played
    from eligible e left join visible v on true left join attempts a on a.round=v.id and a.player=e.player
    group by e.player,e.name,e.division
  ), ranked as (
    select player,name,division,points,played,rank() over(partition by division order by points desc,
      case when $4='participation' then played else 0 end desc) as rank,
      rank() over(partition by division order by points asc,case when $4='participation' then played else 0 end asc) as lower_rank
    from point_totals
  )
  select coalesce(jsonb_agg(jsonb_build_object('name',name,'division',division,'points',points,'played',played,
    'rank',rank,'movement',case when division='intermediate' and rank <= $5 then 'Promotion'
    when division='open' and lower_rank <= $6 then 'Relegation' end) order by division,rank,name,player),'[]')
  from ranked
$$;

create function darbar.season_overview(s darbar.seasons, who darbar.profiles) returns jsonb
language sql set search_path=pg_catalog,darbar as $$
  select (to_jsonb(s)-'owner') || jsonb_build_object(
    'operator',s.owner=who.id or who.role='admin',
    'division',(select e.division from enrolments e where e.season=s.id and e.player=who.id),
    'access',not s.paid or exists(select 1 from passes p where p.season=s.id and p.player=who.id),
    'rounds',coalesce((select jsonb_agg(to_jsonb(x) order by opens_at) from (
      select r.id,r.kind,r.opens_at,r.deadline,r.reveal_at,p.title
      from season_rounds sr join rounds r on r.id=sr.round join packs p on p.id=r.pack where sr.season=s.id) x),'[]'),
    'standings',standings(s.id,s.presence_points,s.absence_points,s.tiebreak,s.promotion,s.relegation),
    'corrections',coalesce((select jsonb_agg(jsonb_build_object('id',ap.id,'decision',ap.decision,'points',ap.awarded,
      'at',ap.decided_at) order by ap.decided_at desc) from appeals ap join attempts a on a.id=ap.attempt
      join season_rounds sr on sr.round=a.round where sr.season=s.id and ap.decided_at is not null),'[]'))
$$;

create function darbar.league(who darbar.profiles, action text, data jsonb) returns jsonb
language plpgsql set search_path=pg_catalog,darbar as $$
declare s seasons; r rounds; a attempts; appeal appeals; season_id uuid; round_id uuid; part_id integer;
  v uuid; mark jsonb; revised jsonb; points integer; checked_reason text:=trim(data->>'reason'); target text;
begin
  if action='season.list' then
    return coalesce((select jsonb_agg(season_overview(x,who) order by x.starts desc) from
      (select * from seasons where state<>'draft' or owner=who.id or who.role='admin' order by starts desc limit 30) x),'[]');
  elsif action='season.create' then
    if who.role not in ('organiser','admin') then raise exception 'Organiser access required' using errcode='42501'; end if;
    insert into seasons(owner,title,starts,ends,paid,payment_mode,price,open_registration,presence_points,absence_points,tiebreak,promotion,relegation,appeal_hours)
    values(who.id,trim(data->>'title'),(data->>'starts')::timestamptz,(data->>'ends')::timestamptz,
      coalesce((data->>'paid')::boolean,false),coalesce(data->>'paymentMode','test'),coalesce((data->>'price')::int,39900),
      coalesce((data->>'registration')::boolean,false),coalesce((data->>'presence')::integer,0),
      coalesce((data->>'absence')::integer,0),coalesce(data->>'tiebreak','shared'),
      coalesce((data->>'promotion')::integer,1),coalesce((data->>'relegation')::integer,0),coalesce((data->>'appealHours')::integer,24))
    returning id into season_id;
    perform audit_event(season_id,'season.created');
    return jsonb_build_object('id',season_id);
  elsif action='appeal.queue' then
    if who.role not in ('reviewer','admin','organiser') then raise exception 'Reviewer access required' using errcode='42501'; end if;
    return coalesce((select jsonb_agg(to_jsonb(x)) from (
      select ap.id,ap.argument,ap.opened_at,ap.part,ap.decision,ap.awarded,s.title,a.grade,
        (select to_jsonb(sug)-'appeal'-'job' from appeal_suggestions sug where sug.appeal=ap.id) as suggestion,
        question_card(ap.version,true) question
      from appeals ap join attempts a on a.id=ap.attempt join season_rounds sr on sr.round=a.round
      join seasons s on s.id=sr.season
      where who.role in ('reviewer','admin') or s.owner=who.id order by ap.opened_at desc limit 100
    ) x),'[]');
  elsif action in ('appeal.open','appeal.resolve') then
    if action='appeal.open' then
      select * into r from rounds where id=(data->>'round')::uuid;
      select se.* into s from seasons se join season_rounds sr on sr.season=se.id where sr.round=r.id for update of se;
      select * into a from attempts where round=r.id and player=who.id and submitted_at is not null;
      if a.id is null or s.state is distinct from 'active' or r.reveal_at>clock_timestamp() or
        r.reveal_at+s.appeal_hours*interval '1 hour'<=clock_timestamp() then raise exception 'Appeal period unavailable'; end if;
      v:=(data->>'version')::uuid;
      part_id:=(data->>'part')::int;
      if not exists(select 1 from jsonb_array_elements(a.grade) m where m->>'version'=v::text and (m->>'part')::int=part_id)
        then raise exception 'Unknown answer part'; end if;
      insert into appeals(attempt,version,part,argument) values(a.id,v,part_id,checked_reason)
        on conflict (attempt,version,part) do nothing returning id into appeal.id;
      if appeal.id is null then select id into appeal.id from appeals where attempt=a.id and version=v and part=part_id; end if;
      return jsonb_build_object('id',appeal.id);
    end if;
    select * into appeal from appeals where id=(data->>'id')::uuid for update;
    select * into a from attempts where id=appeal.attempt for update;
    select se.* into s from seasons se join season_rounds sr on sr.season=se.id where sr.round=a.round for update of se;
    if s.id is null or not (who.role in ('reviewer','admin') or s.owner=who.id) or who.id=a.player
      then raise exception 'Reviewer access required' using errcode='42501'; end if;
    if appeal.decided_at is not null then return jsonb_build_object('decided',true); end if;
    if s.state<>'active' or checked_reason is null or length(checked_reason) not between 5 and 1000 then raise exception 'A decision reason is required on an active season'; end if;
    select value into mark from jsonb_array_elements(a.grade) where value->>'version'=appeal.version::text and (value->>'part')::int=appeal.part;
    points:=coalesce((data->>'points')::int,(mark->>'points')::int);
    if points not between 0 and (mark->>'max')::int then raise exception 'Points exceed the answer rubric'; end if;
    select jsonb_agg(case when value=mark then value||jsonb_build_object('points',points,'review',false) else value end order by ordinality)
      into revised from jsonb_array_elements(a.grade) with ordinality;
    update attempts set score=darbar.score(revised),grade=revised where id=a.id;
    update appeals set reviewer=who.id,decision=checked_reason,awarded=points,decided_at=clock_timestamp() where id=appeal.id;
    perform audit_event(a.id,'appeal.decided',jsonb_build_object('part',appeal.part,'before',mark->'points','after',points,'appeal',appeal.id));
    return jsonb_build_object('decided',true);
  end if;
  select * into s from seasons where id=(data->>'id')::uuid for update;
  if s.id is null then raise exception 'Season unavailable'; end if;
  if action='season.join' then
    if s.state<>'active' or clock_timestamp()>=s.ends or
      not (s.open_registration or exists(select 1 from enrolments where season=s.id and player=who.id)) then raise exception 'Registration is closed'; end if;
    if s.paid and not exists(select 1 from passes where season=s.id and player=who.id) then raise exception 'Season pass required'; end if;
    insert into enrolments values(s.id,who.id,'intermediate') on conflict do nothing;
    return jsonb_build_object('registered',true);
  end if;
  if s.owner<>who.id and who.role<>'admin' then raise exception 'Organiser access required' using errcode='42501'; end if;
  case action
  when 'season.round' then
    if s.state<>'draft' then raise exception 'Schedule season rounds before freezing the rules'; end if;
    target:=data->>'kind';
    if target is null or target not in ('qualifier','league') then raise exception 'Select a league or qualifier round'; end if;
    if not exists(select 1 from packs p where p.id=(data->>'pack')::uuid and (p.owner=who.id or who.role='admin' or exists(
      select 1 from pack_access pa where pa.pack=p.id and pa.organiser=who.id))) then raise exception 'Pack unavailable'; end if;
    if (data->>'opensAt')::timestamptz < s.starts or (data->>'revealAt')::timestamptz > s.ends then raise exception 'Round must fit the season window'; end if;
    perform guard_pack_exposure((data->>'pack')::uuid,(data->>'opensAt')::timestamptz,(data->>'revealAt')::timestamptz,target);
    insert into rounds(pack,kind,opens_at,deadline,reveal_at) values((data->>'pack')::uuid,target,
      (data->>'opensAt')::timestamptz,(data->>'deadline')::timestamptz,(data->>'revealAt')::timestamptz) returning id into round_id;
    insert into season_rounds values(round_id,s.id);
    perform audit_event(round_id,'season.round_scheduled');
    return jsonb_build_object('id',round_id);
  when 'season.transition' then
    target:=data->>'state';
    if s.state='draft' and target='active' and exists(select 1 from season_rounds where season=s.id) then null;
    elsif s.state='active' and target='final' and s.ends<=clock_timestamp()
      and not exists(select 1 from season_rounds sr join rounds r1 on r1.id=sr.round where sr.season=s.id and
        r1.reveal_at+s.appeal_hours*interval '1 hour'>clock_timestamp())
      and not exists(select 1 from season_rounds sr join attempts a1 on a1.round=sr.round
        join appeals ap on ap.attempt=a1.id where sr.season=s.id and ap.decided_at is null) then null;
    elsif s.state='final' and target='archived' then null;
    else raise exception 'Schedule a round, or wait for the season and its appeals to close'; end if;
    update seasons set state=target where id=s.id;
    perform audit_event(s.id,'season.'||target);
    return jsonb_build_object('state',target);
  when 'season.assign','season.comp' then
    if s.state not in ('draft','active') then raise exception 'Final seasons are read-only'; end if;
    v:=(data->>'player')::uuid;
    if not exists(select 1 from profiles where id=v) then raise exception 'Player unavailable'; end if;
    if action='season.comp' then
      insert into passes(season,player,type) values(s.id,v,'complimentary') on conflict do nothing;
      perform audit_event(s.id,'season.complimentary_pass',jsonb_build_object('player',v));
    end if;
    insert into enrolments values(s.id,v,coalesce(data->>'division','intermediate'))
    on conflict (season,player) do update set division=excluded.division;
    perform audit_event(s.id,'season.division_assigned',jsonb_build_object('player',v,'division',coalesce(data->>'division','intermediate')));
    return jsonb_build_object('assigned',true);
  else raise exception 'Unknown season action';
  end case;
end $$;
