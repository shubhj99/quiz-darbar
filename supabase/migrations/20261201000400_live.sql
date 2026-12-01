create table darbar.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check(code ~ '^[A-F0-9]{8}$'),
  title text not null check(length(title) between 1 and 100),
  owner uuid not null references darbar.profiles(id),
  host uuid not null references darbar.profiles(id),
  backup_host uuid references darbar.profiles(id),
  pack uuid not null references darbar.packs(id),
  mode text not null check(mode in ('solo','team')),
  phase text not null default 'lobby' check(phase in ('lobby','open','locked','revealed','ended')),
  position integer not null default 0,
  revision integer not null default 0,
  deadline timestamptz,
  standings_visible boolean not null default false,
  created_at timestamptz not null default now()
);
create table darbar.teams (
  room uuid references darbar.rooms(id),
  id uuid default gen_random_uuid(),
  name text not null check(length(name) between 1 and 60),
  submitter uuid references darbar.profiles(id),
  primary key(room,id),
  unique(room,name)
);
create table darbar.room_members (
  room uuid references darbar.rooms(id),
  player uuid references darbar.profiles(id),
  team uuid,
  primary key(room,player),
  foreign key(room,team) references darbar.teams(room,id),
  joined_at timestamptz not null default now()
);
create index room_members_player on darbar.room_members(player,room);
create table darbar.live_answers (
  receipt uuid primary key default gen_random_uuid(),
  room uuid not null references darbar.rooms(id),
  position integer not null,
  seat uuid not null,
  player uuid not null references darbar.profiles(id),
  answers jsonb not null,
  grade jsonb not null,
  submitted_at timestamptz not null default clock_timestamp(),
  unique(room,position,seat)
);
alter table darbar.rooms enable row level security;
alter table darbar.teams enable row level security;
alter table darbar.room_members enable row level security;
alter table darbar.live_answers enable row level security;

create table public.quiz_room_signal (
  room uuid primary key,
  revision integer not null
);
alter table public.quiz_room_signal enable row level security;
revoke all on public.quiz_room_signal from anon,authenticated;
grant select on public.quiz_room_signal to authenticated;
create function public.quiz_room_member(room_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,darbar as $$
  select exists(select 1 from rooms r where r.id=room_id and
    (r.host=auth.uid() or r.owner=auth.uid() or exists(select 1 from room_members m where m.room=r.id and m.player=auth.uid())))
$$;
revoke all on function public.quiz_room_member(uuid) from public,anon,authenticated;
grant execute on function public.quiz_room_member(uuid) to authenticated;
create policy scoped_room_signal on public.quiz_room_signal for select to authenticated using (public.quiz_room_member(room));
alter publication supabase_realtime add table public.quiz_room_signal;

create function darbar.room_signal(room_id uuid) returns void
language sql set search_path=pg_catalog,darbar as $$
  insert into public.quiz_room_signal(room,revision) select id,revision from rooms where id=$1
  on conflict (room) do update set revision=excluded.revision
$$;

create function darbar.live_scores(room_id uuid, mode text, active_position integer, include_active boolean, projector boolean)
returns jsonb language sql stable set search_path=pg_catalog,darbar as $$
  with seats as (
    select t.id as seat,t.name from teams t where $2='team' and t.room=$1
    union all
    select m.player as seat,p.name from room_members m join profiles p on p.id=m.player where $2='solo' and m.room=$1
  ), totals as (
    select s.seat,s.name,coalesce(sum(score(a.grade)),0) as points,count(a.receipt) as submitted
    from seats s left join live_answers a on a.room=$1 and a.seat=s.seat and
      (a.position<$3 or ($4 and a.position=$3)) group by s.seat,s.name
  ), ranked as (
    select totals.*,rank() over(order by points desc) as rank,dense_rank() over(order by seat) as bib from totals
  )
  select coalesce(jsonb_agg(jsonb_build_object('name',case when $5 and $2='solo' then 'Player '||bib else name end,
    'points',points,'rank',rank,'submitted',submitted) order by rank,name,seat),'[]') from ranked
$$;

create function darbar.live_state(r darbar.rooms, who darbar.profiles, projector boolean) returns jsonb
language plpgsql set search_path=pg_catalog,darbar as $$
declare m room_members; t teams; a live_answers; v uuid; host_view boolean; seat_id uuid; can_submit boolean; count_items integer;
  instant timestamptz:=clock_timestamp(); phase text:=r.phase;
begin
  select * into m from room_members where room=r.id and player=who.id;
  if r.id is null or (who.id is distinct from r.host and who.id is distinct from r.owner and m.player is null)
    then raise exception 'Room unavailable' using errcode='42501'; end if;
  host_view:=not projector and r.host=who.id;
  select count(*) into count_items from pack_items where pack=r.pack;
  select version into v from pack_items where pack=r.pack and position=r.position;
  if r.phase='open' and instant>=r.deadline then phase:='expired'; end if;
  if not projector and m.player is not null then
    if r.mode='team' then
      select * into t from teams where room=r.id and id=m.team;
      seat_id:=t.id;
      can_submit:=t.submitter=who.id;
    else
      seat_id:=m.player;
      can_submit:=true;
    end if;
    select * into a from live_answers where room=r.id and position=r.position and seat=seat_id;
  end if;
  return jsonb_build_object('id',r.id,'title',r.title,'mode',r.mode,'phase',phase,'position',r.position,
    'revision',r.revision,'deadline',r.deadline,'serverTime',instant,'visibleStandings',r.standings_visible,
    'count',count_items,'isHost',host_view,'code',case when not projector then r.code end,
    'canTakeOver',not projector and coalesce(who.id=r.backup_host,false) and r.phase<>'ended',
    'backup',case when host_view then (select name from profiles where id=r.backup_host) end,
    'confirmedCount',case when host_view and r.position>0 then (select count(*) from live_answers la where la.room=r.id and la.position=r.position) end,
    'question',case when phase not in ('lobby','ended') then question_card(v,phase='revealed') end,
    'receipt',a.receipt,'answers',a.answers,'grade',case when phase in ('revealed','ended') then a.grade end,
    'team',t.name,'canSubmit',coalesce(can_submit,false) and phase='open' and a.receipt is null,
    'standings',case when r.standings_visible or phase='ended' then live_scores(r.id,r.mode,r.position,true,projector) else '[]'::jsonb end,
    'roster',case when host_view then coalesce((select jsonb_agg(jsonb_build_object('id',m1.player,'name',p.name,'team',m1.team) order by p.name)
      from room_members m1 join profiles p on p.id=m1.player where m1.room=r.id),'[]') end,
    'teams',case when host_view then coalesce((select jsonb_agg(to_jsonb(t1)-'room' order by t1.name) from teams t1 where t1.room=r.id),'[]') end,
    'entries',case when host_view and phase in ('locked','revealed','ended') then coalesce((select jsonb_agg(jsonb_build_object(
      'receipt',la.receipt,'name',coalesce(t2.name,p.name),'grade',la.grade) order by la.submitted_at)
      from live_answers la join profiles p on p.id=la.player left join teams t2 on t2.room=la.room and t2.id=la.seat
      where la.room=r.id and (phase='ended' or la.position=r.position)),'[]') end);
end $$;

create function darbar.live(who darbar.profiles, action text, data jsonb) returns jsonb
language plpgsql set search_path=pg_catalog,darbar as $$
declare r rooms; a live_answers; t teams; m room_members; who_target uuid; version_id uuid; seat_id uuid;
  target text:=data->>'target'; seconds integer; points integer; mark jsonb; revised jsonb; explanation text; answers jsonb;
begin
  case action
  when 'live.list' then
    return coalesce((select jsonb_agg(to_jsonb(x)) from (
      select r1.id,r1.title,r1.phase,r1.mode,r1.host=who.id as hosting from rooms r1 where r1.host=who.id or r1.owner=who.id or
        exists(select 1 from room_members rm where rm.room=r1.id and rm.player=who.id)
      order by created_at desc limit 50) x),'[]');
  when 'live.packs' then
    if who.role not in ('organiser','admin') then raise exception 'Host access required' using errcode='42501'; end if;
    return coalesce((select jsonb_agg(to_jsonb(x)) from (
      select id,title,theme from packs p where (p.owner=who.id or who.role='admin' or exists(
        select 1 from pack_access pa where pa.pack=p.id and pa.organiser=who.id)) order by created_at desc limit 100) x),'[]');
  when 'live.create' then
    if who.role not in ('organiser','admin') then raise exception 'Host access required' using errcode='42501'; end if;
    if not exists(select 1 from packs p where p.id=(data->>'pack')::uuid and (p.owner=who.id or who.role='admin' or exists(
      select 1 from pack_access pa where pa.pack=p.id and pa.organiser=who.id))) then raise exception 'Pack unavailable'; end if;
    perform guard_pack_exposure((data->>'pack')::uuid,null,null,'live');
    insert into rooms(code,title,owner,host,pack,mode) values(upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),
      trim(data->>'title'),who.id,who.id,(data->>'pack')::uuid,data->>'mode') returning * into r;
    perform room_signal(r.id);
    perform audit_event(r.id,'live.created');
    return live_state(r,who,false);
  when 'live.join' then
    select * into r from rooms where code=upper(trim(data->>'code')) for update;
    if r.id is null or r.phase='ended' then return jsonb_build_object('_quizError','Room code unavailable'); end if;
    insert into room_members(room,player) values(r.id,who.id) on conflict do nothing;
    return live_state(r,who,false);
  when 'live.get' then
    select * into r from rooms where id=(data->>'id')::uuid;
    return live_state(r,who,coalesce((data->>'projector')::boolean,false));
  else null;
  end case;

  select * into r from rooms where id=(data->>'id')::uuid for update;
  if action='live.submit' then
    select * into m from room_members where room=r.id and player=who.id;
    if m.player is null then raise exception 'Room unavailable' using errcode='42501'; end if;
    if r.mode='team' then
      select * into t from teams where room=r.id and id=m.team;
      if t.submitter is distinct from who.id then raise exception 'Only the designated team submitter may send an answer' using errcode='42501'; end if;
      seat_id:=t.id;
    else seat_id:=m.player; end if;
    if (data->>'position')::int is distinct from r.position then raise exception 'Question changed. Reload the room'; end if;
    if exists(select 1 from live_answers where room=r.id and position=r.position and seat=seat_id) then return live_state(r,who,false); end if;
    if r.phase<>'open' or r.deadline<=clock_timestamp() then raise exception 'Late: this question is locked'; end if;
    select version into version_id from pack_items where pack=r.pack and position=r.position;
    answers:=data->'answers';
    if not valid_answers(jsonb_build_object(version_id::text,answers))
      or jsonb_array_length(answers)>(select jsonb_array_length(content->'parts') from versions where id=version_id)
      then raise exception 'Invalid answers'; end if;
    insert into live_answers(room,position,seat,player,answers,grade)
      values(r.id,r.position,seat_id,who.id,answers,grade_question(version_id,answers));
    return live_state(r,who,false);
  end if;
  if action='live.takeover' then
    if r.backup_host is distinct from who.id or r.phase='ended' then raise exception 'Designated backup host access required' using errcode='42501'; end if;
    if r.revision is distinct from (data->>'revision')::int then raise exception 'Host state changed. Review the latest room state'; end if;
    update rooms set host=who.id,backup_host=null,revision=revision+1 where id=r.id returning * into r;
    perform audit_event(r.id,'live.backup_took_over');
    perform room_signal(r.id);
    return live_state(r,who,false);
  end if;
  if r.host is distinct from who.id then raise exception 'Current host access required' using errcode='42501'; end if;
  if action='live.export' then
    if r.phase<>'ended' then raise exception 'End the session before exporting results'; end if;
    return live_scores(r.id,r.mode,r.position,true,false);
  end if;
  if r.revision is distinct from (data->>'revision')::int then raise exception 'Host state changed. Review the latest room state'; end if;
  if action='live.transition' then
    if target='open' and r.phase in ('lobby','revealed') then
      if not exists(select 1 from pack_items where pack=r.pack and position=r.position+1) then raise exception 'No next question'; end if;
      seconds:=coalesce((data->>'seconds')::int,60);
      if seconds not between 5 and 900 then raise exception 'Enter 5 to 900 seconds'; end if;
      update rooms set phase='open',position=position+1,deadline=clock_timestamp()+make_interval(secs=>seconds),
        standings_visible=false,revision=revision+1 where id=r.id returning * into r;
    elsif target='locked' and r.phase='open' then
      update rooms set phase=target,revision=revision+1 where id=r.id returning * into r;
    elsif (target='revealed' and r.phase='locked') or
      (target='ended' and r.phase in ('lobby','revealed') and (r.position=0 or r.position=(select count(*) from pack_items where pack=r.pack))) then
      update rooms set phase=target,revision=revision+1 where id=r.id returning * into r;
    elsif target in ('standings','hide standings') and r.phase='revealed' then
      update rooms set standings_visible=target='standings',revision=revision+1 where id=r.id returning * into r;
    else raise exception 'That action is unavailable in this room phase'; end if;
    perform audit_event(r.id,'live.'||target);
  elsif action='live.transfer' then
    who_target:=(data->>'player')::uuid;
    if r.phase='ended' or not exists(select 1 from room_members where room=r.id and player=who_target) then raise exception 'Select a participant in this room'; end if;
    update rooms set host=who_target,backup_host=case when backup_host=who_target then null else backup_host end,revision=revision+1 where id=r.id returning * into r;
    perform audit_event(r.id,'live.host_transferred',jsonb_build_object('host',who_target));
  elsif action='live.backup' then
    who_target:=(data->>'player')::uuid;
    if r.phase='ended' or who_target=who.id or (who_target is not null and not exists(
      select 1 from room_members where room=r.id and player=who_target)) then raise exception 'Select a participant in this room'; end if;
    update rooms set backup_host=who_target,revision=revision+1 where id=r.id returning * into r;
    perform audit_event(r.id,'live.backup_designated',jsonb_build_object('backup',who_target));
  elsif action='live.team' then
    if r.phase<>'lobby' or r.mode<>'team' then raise exception 'Team rosters can change in the lobby'; end if;
    insert into teams(room,name) values(r.id,trim(data->>'name'));
    update rooms set revision=revision+1 where id=r.id returning * into r;
  elsif action='live.assign' then
    if r.phase<>'lobby' or r.mode<>'team' then raise exception 'Team rosters can change in the lobby'; end if;
    who_target:=(data->>'player')::uuid;
    select * into t from teams where room=r.id and id=(data->>'team')::uuid;
    if t.id is null then raise exception 'Team unavailable'; end if;
    update room_members set team=t.id where room=r.id and player=who_target;
    if not found then raise exception 'Participant unavailable'; end if;
    update teams set submitter=null where room=r.id and submitter=who_target;
    if (data->>'submitter')::boolean then update teams set submitter=who_target where room=r.id and id=t.id; end if;
    update rooms set revision=revision+1 where id=r.id returning * into r;
    perform audit_event(r.id,'live.team_assignment',jsonb_build_object('team',t.id,'player',who_target));
  elsif action='live.grade' then
    if r.phase not in ('locked','revealed') then raise exception 'Lock the question first'; end if;
    select * into a from live_answers where room=r.id and position=r.position and receipt=(data->>'receipt')::uuid for update;
    if a.receipt is null then raise exception 'Submission unavailable'; end if;
    if a.player=who.id or exists(select 1 from room_members rm where rm.room=r.id and rm.player=who.id and rm.team=a.seat)
      then raise exception 'Host cannot adjudicate their own submission'; end if;
    select value into mark from jsonb_array_elements(a.grade) where (value->>'part')::int=(data->>'part')::int;
    points:=(data->>'points')::int;
    explanation:=trim(data->>'reason');
    if mark is null or points is null or points not between 0 and (mark->>'max')::int or
      coalesce(length(explanation),0) not between 5 and 1000 then raise exception 'Enter valid points and a decision reason'; end if;
    select jsonb_agg(case when value=mark then value||jsonb_build_object('points',points,'review',false)
      else value end order by ordinality) into revised from jsonb_array_elements(a.grade) with ordinality;
    update live_answers set grade=revised where receipt=a.receipt;
    update rooms set revision=revision+1 where id=r.id returning * into r;
    perform audit_event(r.id,'live.grade_changed',jsonb_build_object('receipt',a.receipt,'part',mark->'part','before',mark->'points','after',points,'reason',explanation));
  else raise exception 'Unknown live action'; end if;
  perform room_signal(r.id);
  return live_state(r,who,false);
end $$;

create table darbar.pack_access (
  pack uuid references darbar.packs(id),
  organiser uuid references darbar.profiles(id),
  primary key(pack,organiser)
);
alter table darbar.pack_access enable row level security;
