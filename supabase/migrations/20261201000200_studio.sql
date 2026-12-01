create table darbar.ai_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  day_limit integer not null default 1000000 check (day_limit between 0 and 100000000),
  month_limit integer not null default 5000000 check (month_limit between 0 and 1000000000),
  job_limit integer not null default 50000 check (job_limit between 0 and 1000000),
  schedule_enabled boolean not null default false,
  schedule_template jsonb check(schedule_template is null or length(schedule_template::text)<=7000)
);
insert into darbar.ai_settings default values;
create table darbar.ai_jobs (
  id uuid primary key,
  actor uuid not null references darbar.profiles(id),
  mode text not null check(mode in ('mock','real')),
  status text not null check(status in ('running','succeeded','failed','cancelled')),
  held integer not null check(held>=0),
  input_tokens integer check(input_tokens>=0),
  output_tokens integer check(output_tokens>=0),
  issue text,
  result jsonb,
  started_at timestamptz not null default now(),
  completed_at timestamptz
);
create index ai_jobs_started on darbar.ai_jobs(started_at);
alter table darbar.ai_settings enable row level security;
alter table darbar.ai_jobs enable row level security;

create function darbar.ai_controls(who darbar.profiles, action text, data jsonb) returns jsonb
language plpgsql set search_path=pg_catalog,darbar as $$
declare job_id uuid:=(data->>'id')::uuid;
begin
  if who.role<>'admin' then raise exception 'Studio requires an admin' using errcode='42501'; end if;
  case action
  when 'ai.get' then
    return jsonb_build_object('settings',(select to_jsonb(s)-'singleton' from ai_settings s),
      'jobs',coalesce((select jsonb_agg(to_jsonb(x) order by started_at desc) from
        (select * from ai_jobs order by started_at desc limit 30) x),'[]'));
  when 'ai.settings' then
    update ai_settings set enabled=(data->>'enabled')::boolean,
      day_limit=(data->>'day_limit')::integer,month_limit=(data->>'month_limit')::integer,job_limit=(data->>'job_limit')::integer;
    perform audit_event(who.id,'ai.settings_changed');
    return jsonb_build_object('saved',true);
  when 'ai.cancel' then
    update ai_jobs set status='cancelled',issue='Cancelled by operator',completed_at=clock_timestamp()
      where id=job_id and status='running';
    if found then perform audit_event(job_id,'ai.cancelled'); end if;
    return jsonb_build_object('cancelled',found);
  when 'ai.schedule' then
    if data->>'enabled'='true' and jsonb_typeof(data->'template') is distinct from 'object'
      then raise exception 'Provide a scheduled generation brief'; end if;
    update ai_settings set schedule_enabled=(data->>'enabled')::boolean,
      schedule_template=coalesce(data->'template',schedule_template);
    perform audit_event(who.id,'ai.schedule_changed');
    return jsonb_build_object('saved',true);
  else raise exception 'Unknown AI action';
  end case;
end $$;

create function public.quiz_studio_worker(action text, data jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,darbar as $$
declare who profiles; job ai_jobs; settings ai_settings; job_id uuid:=(data->>'id')::uuid;
  amount integer:=(data->>'hold')::integer; content jsonb; generated jsonb:='[]'; cost integer;
begin
  select * into who from profiles where id=(data->>'actor')::uuid and role='admin';
  if who.id is null then raise exception 'Studio requires an admin' using errcode='42501'; end if;
  if action='schedule_plan' then
    return (select case when s.enabled and s.schedule_enabled then
      s.schedule_template||jsonb_build_object('id',md5('studio:'||(clock_timestamp() at time zone 'UTC')::date::text)::uuid)
      end from ai_settings s);
  elsif action='review_input' then
    return (select jsonb_build_object('given',mark->>'given','answer',part_data->>'answer','aliases',part_data->'aliases','points',part_data->'points')
      from appeals ap join attempts a on a.id=ap.attempt join versions v on v.id=ap.version
      cross join lateral jsonb_array_elements(a.grade) mark
      cross join lateral (select v.content->'parts'->ap.part as part_data) p
      where ap.id=(data->>'appeal')::uuid and ap.decided_at is null
        and mark->>'version'=ap.version::text and (mark->>'part')::int=ap.part);
  end if;
  if action='start' then
    select * into settings from ai_settings for update;
    update ai_jobs set status='failed',issue='Worker timed out. Start a new job.',completed_at=clock_timestamp()
      where status='running' and started_at < clock_timestamp()-interval '90 seconds';
    select * into job from ai_jobs where id=job_id;
    if job.id is not null then
      if job.actor<>who.id then raise exception 'Job unavailable' using errcode='42501'; end if;
      return jsonb_build_object('started',false,'status',job.status,'result',job.result);
    end if;
    if not settings.enabled then raise exception 'AI is disabled by the operator'; end if;
    if amount is null or amount<0 or amount>settings.job_limit then raise exception 'Per-job AI spending limit reached'; end if;
    if amount+(select coalesce(sum(held),0) from ai_jobs where started_at>=date_trunc('day',clock_timestamp() at time zone 'UTC') at time zone 'UTC')>settings.day_limit
      then raise exception 'Daily AI spending limit reached'; end if;
    if amount+(select coalesce(sum(held),0) from ai_jobs where started_at>=date_trunc('month',clock_timestamp() at time zone 'UTC') at time zone 'UTC')>settings.month_limit
      then raise exception 'Monthly AI spending limit reached'; end if;
    if exists(select 1 from ai_jobs where actor=who.id and status='running') then raise exception 'A studio job is already running'; end if;
    insert into ai_jobs(id,actor,mode,status,held) values(job_id,who.id,data->>'mode','running',amount);
    return jsonb_build_object('started',true);
  end if;
  select * into job from ai_jobs where id=job_id and actor=who.id for update;
  if job.id is null then raise exception 'Job unavailable' using errcode='42501'; end if;
  if job.status<>'running' then return jsonb_build_object('status',job.status,'result',job.result); end if;
  if action='fail' then
    update ai_jobs set status='failed',issue=left(data->>'issue',250),completed_at=clock_timestamp() where id=job_id;
    return jsonb_build_object('status','failed');
  elsif action='review_finish' then
    if coalesce(length(data->>'reason'),0) not between 5 and 1000 or data->>'certainty' not in ('low','medium','high')
      then raise exception 'Invalid marking suggestion'; end if;
    insert into appeal_suggestions(appeal,job,points,reason,certainty)
      values((data->>'appeal')::uuid,job_id,(data->>'points')::int,data->>'reason',data->>'certainty')
      on conflict (appeal) do update set job=excluded.job,points=excluded.points,reason=excluded.reason,certainty=excluded.certainty;
    update ai_jobs set status='succeeded',held=coalesce((data->>'cost')::int,job.held),input_tokens=(data->>'input')::int,
      output_tokens=(data->>'output')::int,completed_at=clock_timestamp() where id=job_id;
    return jsonb_build_object('status','succeeded');
  elsif action='finish' then
    if jsonb_typeof(data->'drafts') is distinct from 'array' then raise exception 'Invalid generated draft pack'; end if;
    if jsonb_array_length(data->'drafts') not between 1 and 20 then raise exception 'Invalid generated question count'; end if;
    for content in select value from jsonb_array_elements(data->'drafts') loop
      generated:=generated||jsonb_build_array(editorial(who,'question.save',jsonb_build_object('content',content)));
    end loop;
    cost:=coalesce((data->>'cost')::int,job.held);
    update ai_jobs set status='succeeded',result=generated,held=cost,input_tokens=(data->>'input')::int,
      output_tokens=(data->>'output')::int,completed_at=clock_timestamp() where id=job_id;
    return jsonb_build_object('status','succeeded','result',generated);
  end if;
  raise exception 'Unknown worker action';
end $$;
revoke all on function public.quiz_studio_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.quiz_studio_worker(text,jsonb) to service_role;
