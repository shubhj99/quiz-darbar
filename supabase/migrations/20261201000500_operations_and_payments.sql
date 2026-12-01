create table darbar.orders (
  id uuid primary key default gen_random_uuid(),
  season uuid not null references darbar.seasons(id),
  player uuid not null references darbar.profiles(id),
  amount integer not null check(amount>0),
  currency text not null default 'INR' check(currency='INR'),
  mode text not null check(mode in ('test','live')),
  terms jsonb not null,
  provider_order text unique,
  provider_payment text unique,
  status text not null default 'creating' check(status in ('creating','pending','failed','captured','refunded','attention')),
  refund_amount integer not null default 0 check(refund_amount>=0 and refund_amount<=amount),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index one_active_order on darbar.orders(season,player,mode) where status in ('creating','pending','attention','captured');
create table darbar.payment_events (
  event_id text primary key,
  order_id uuid references darbar.orders(id),
  category text not null,
  processed_at timestamptz not null default now()
);
create table darbar.refunds (
  id text primary key,
  provider_payment text not null,
  mode text not null check(mode in ('test','live')),
  amount integer not null check(amount>0),
  created_at timestamptz not null default now()
);
create table darbar.invite_log (
  id uuid primary key default gen_random_uuid(),
  actor uuid not null references darbar.profiles(id),
  at timestamptz not null default now(),
  result text not null check(result in ('reserved','sent','failed'))
);
alter table darbar.orders enable row level security;
alter table darbar.payment_events enable row level security;
alter table darbar.refunds enable row level security;
alter table darbar.invite_log enable row level security;

create function public.quiz_invite_worker(action text, data jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,darbar as $$
declare staff uuid:=(data->>'actor')::uuid; ticket uuid:=(data->>'ticket')::uuid; invited uuid:=(data->>'player')::uuid;
begin
  if not exists(select 1 from profiles where id=staff and role='admin') then raise exception 'Admin access required' using errcode='42501'; end if;
  if action='reserve' then
    perform rate_limit(staff,'invite',5);
    insert into invite_log(actor,result) values(staff,'reserved') returning id into ticket;
    return jsonb_build_object('ticket',ticket);
  elsif action='sent' then
    if not exists(select 1 from invite_log where id=ticket and actor=staff and result='reserved') then raise exception 'Invite ticket unavailable'; end if;
    if coalesce(data->>'role','') not in ('player','editor','reviewer','organiser') then raise exception 'Invalid invitation role'; end if;
    insert into profiles(id,name,role) values(invited,trim(data->>'name'),data->>'role') on conflict (id) do nothing;
    update invite_log set result='sent' where id=ticket;
    insert into audit(actor,entity,action) values(staff,invited,'pilot.invited');
    return jsonb_build_object('invited',true);
  elsif action='failed' then
    update invite_log set result='failed' where id=ticket and actor=staff and result='reserved';
    return jsonb_build_object('failed',true);
  end if;
  raise exception 'Unknown invitation action';
end $$;
revoke all on function public.quiz_invite_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.quiz_invite_worker(text,jsonb) to service_role;

create function public.quiz_order_worker(action text, data jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,darbar as $$
declare who uuid:=(data->>'actor')::uuid; s seasons; o orders; mode_now text:=data->>'mode'; event text:=data->>'eventId';
  provider text:=data->>'order'; payment text:=data->>'payment'; action_id uuid:=(data->>'id')::uuid;
  event_type text:=data->>'eventType'; amount_now int:=(data->>'amount')::int; refunded integer;
begin
  if mode_now is null or mode_now not in ('test','live') then raise exception 'Invalid payment mode'; end if;
  if action='start' then
    if not exists(select 1 from profiles where id=who) then raise exception 'Pilot account required' using errcode='42501'; end if;
    perform rate_limit(who,'checkout',8);
    select * into s from seasons where id=(data->>'season')::uuid for update;
    if s.id is null or s.state<>'active' or not s.paid or s.payment_mode<>mode_now or s.ends<=clock_timestamp() or
      not (s.open_registration or exists(select 1 from enrolments where season=s.id and player=who))
      then raise exception 'Season checkout unavailable'; end if;
    if exists(select 1 from passes where player=who and season=s.id) then return jsonb_build_object('status','pass granted'); end if;
    select * into o from orders where season=s.id and player=who and mode=mode_now and status in ('creating','pending','attention','captured');
    if o.id is not null then return (to_jsonb(o)-'player'-'provider_payment')||jsonb_build_object('created',false); end if;
    insert into orders(season,player,amount,mode,terms) values(s.id,who,s.price,mode_now,
      jsonb_build_object('title',s.title,'starts',s.starts,'ends',s.ends,'price',s.price)) returning * into o;
    return (to_jsonb(o)-'player')||jsonb_build_object('created',true);
  elsif action in ('pending','attention') then
    select * into o from orders where id=action_id and player=who and mode=mode_now for update;
    if o.id is null or o.status<>'creating' then raise exception 'Order reservation unavailable'; end if;
    if action='pending' and (provider is null or provider !~ '^order_[a-zA-Z0-9]{10,60}$') then raise exception 'Invalid provider order ID'; end if;
    update orders set status=action,provider_order=provider,updated_at=now() where id=o.id returning * into o;
    return to_jsonb(o)-'player';
  elsif action='event' then
    if length(event) not between 1 and 200 or payment is null or payment !~ '^pay_[a-zA-Z0-9]{10,60}$'
      or event_type not in ('payment.captured','payment.failed','refund.processed') then raise exception 'Invalid payment event'; end if;
    if exists(select 1 from payment_events where event_id=event) then return jsonb_build_object('status','duplicate'); end if;
    if event_type='refund.processed' then
      if coalesce(length(data->>'refund'),0) not between 5 and 100 or amount_now is null or amount_now<1 then raise exception 'Invalid refund event'; end if;
      perform pg_advisory_xact_lock(hashtextextended(payment,0));
      select * into o from orders where provider_payment=payment and mode=mode_now for update;
      insert into refunds(id,provider_payment,mode,amount) values(data->>'refund',payment,mode_now,amount_now) on conflict do nothing;
      if o.id is not null then
        select least(o.amount,coalesce(sum(amount),0))::int into refunded from refunds where provider_payment=payment and mode=mode_now;
        update orders set refund_amount=refunded,status=case when refunded=o.amount then 'refunded' else status end,
          updated_at=now() where id=o.id;
        if refunded=o.amount then delete from passes where season=o.season and player=o.player and type='razorpay'; end if;
      end if;
    else
      perform pg_advisory_xact_lock(hashtextextended(payment,0));
      select * into o from orders where provider_order=provider and mode=mode_now for update;
      if o.id is null then raise exception 'Order awaiting reconciliation'; end if;
      if amount_now is distinct from o.amount or data->>'currency' is distinct from o.currency then raise exception 'Payment amount or currency mismatch'; end if;
      if event_type='payment.captured' then
        if data->>'status' is distinct from 'captured' then raise exception 'Payment is not captured'; end if;
        if o.provider_payment is not null and o.provider_payment<>payment then raise exception 'Conflicting captured payment'; end if;
        select least(o.amount,coalesce(sum(amount),0))::int into refunded from refunds where provider_payment=payment and mode=mode_now;
        update orders set status=case when refunded=o.amount then 'refunded' else 'captured' end,provider_payment=payment,
          refund_amount=refunded,updated_at=now() where id=o.id;
        if refunded<o.amount then
          insert into passes(season,player,type) values(o.season,o.player,'razorpay') on conflict do nothing;
        end if;
      elsif o.status='pending' then
        insert into audit(entity,action) values(o.id,'payment.attempt_failed');
      end if;
    end if;
    insert into payment_events(event_id,order_id,category) values(event,o.id,event_type) on conflict do nothing;
    return jsonb_build_object('status','processed');
  end if;
  raise exception 'Unknown payment operation';
end $$;
revoke all on function public.quiz_order_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.quiz_order_worker(text,jsonb) to service_role;

create function darbar.operations(who darbar.profiles, action text, data jsonb) returns jsonb
language plpgsql set search_path=pg_catalog,darbar as $$
declare requested uuid;
begin
  if action='orders.mine' then return coalesce((select jsonb_agg(to_jsonb(x)) from (
    select id,season,amount,currency,mode,terms,status,created_at from orders where player=who.id order by created_at desc limit 50
  ) x),'[]'); end if;
  if who.role<>'admin' then raise exception 'Admin access required' using errcode='42501'; end if;
  case action
  when 'ops.dashboard' then return jsonb_build_object(
    'rooms',(select count(*) from rooms where phase<>'ended'),
    'editorial',(select count(*) from questions where state in ('draft','in review')),
    'appeals',(select count(*) from appeals where decided_at is null),
    'flagged',(select count(*) from attempts a cross join lateral jsonb_array_elements(a.grade) m where m->>'review'='true'),
    'ai30',(select coalesce(sum(held),0) from ai_jobs where started_at>=now()-interval '30 days'),
    'emailFailures',(select count(*) from invite_log where result='failed' and at>=now()-interval '30 days'),
    'paymentFailures',(select count(*) from payment_events where category='payment.failed' and processed_at>=now()-interval '30 days'),
    'reconciliation',(select count(*) from orders where status='attention' or (status='creating' and created_at<now()-interval '2 minutes')),
    'orderQueue',coalesce((select jsonb_agg(to_jsonb(x)) from (select id,amount,mode,status,provider_order,created_at from orders
      where status='attention' or (status='creating' and created_at<now()-interval '2 minutes') order by created_at limit 50) x),'[]'),
    'active30',(select count(distinct player) from attempts where submitted_at>=now()-interval '30 days'),
    'returning30',(select count(*) from (select player from attempts where submitted_at>=now()-interval '30 days'
      group by player having count(distinct round)>1) x),
    'enrolments',(select count(*) from enrolments),
    'passHolders',(select count(distinct (season,player)) from passes),
    'approvalHours',(select round(avg(extract(epoch from (a.at-q.created_at))/3600)::numeric,2)
      from questions q join lateral (select min(at) as at from audit where entity=q.id and action='question.approved') a on true),
    'requests',coalesce((select jsonb_agg(to_jsonb(x)) from (select ar.player,ar.requested_at,p.name
      from account_requests ar join profiles p on p.id=ar.player where resolved_at is null order by requested_at limit 50) x),'[]'),
    'players',coalesce((select jsonb_agg(to_jsonb(x)) from (select id,name,role from profiles order by name limit 100) x),'[]')
  );
  when 'ops.share_pack' then
    if not exists(select 1 from profiles where id=(data->>'organiser')::uuid and role='organiser') then raise exception 'Select an organiser'; end if;
    insert into pack_access values((data->>'pack')::uuid,(data->>'organiser')::uuid) on conflict do nothing;
    perform audit_event((data->>'pack')::uuid,'pack.shared',jsonb_build_object('organiser',data->>'organiser'));
    return jsonb_build_object('shared',true);
  when 'ops.order_release' then
    requested:=(data->>'id')::uuid;
    if data->>'confirmed' is distinct from 'true' or coalesce(length(trim(data->>'reason')),0) not between 10 and 500 then
      raise exception 'Record why the provider confirms there was no order';
    end if;
    update orders set status='failed',updated_at=now() where id=requested and provider_order is null
      and (status='attention' or (status='creating' and created_at<now()-interval '2 minutes'));
    if not found then raise exception 'Only a stalled reservation without a provider order can be released'; end if;
    perform audit_event(requested,'order.released',jsonb_build_object('reason',trim(data->>'reason')));
    return jsonb_build_object('released',true);
  when 'ops.deactivate' then
    requested:=(data->>'player')::uuid;
    if not exists(select 1 from account_requests where player=requested and resolved_at is null) or
      exists(select 1 from profiles where id=requested and role<>'player') then raise exception 'Only player deletion requests can be processed here'; end if;
    update profiles set name='Deleted player' where id=requested;
    insert into disabled_accounts values(requested) on conflict do nothing;
    update attempts set answers='{}',grade=(select coalesce(jsonb_agg(value-'given'),'[]') from jsonb_array_elements(grade)) where player=requested;
    update live_answers set answers='[]',grade=(select coalesce(jsonb_agg(value-'given'),'[]') from jsonb_array_elements(grade)) where player=requested;
    delete from bookmarks where player=requested;
    update account_requests set resolved_at=now() where player=requested;
    perform audit_event(requested,'account.scrubbed');
    return jsonb_build_object('processed',true);
  else raise exception 'Unknown operator action';
  end case;
end $$;

create table darbar.disabled_accounts (
  player uuid primary key references darbar.profiles(id)
);
alter table darbar.disabled_accounts enable row level security;

create or replace function public.quiz_darbar(action text, data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=pg_catalog,darbar as $$
declare who profiles;
begin
  if action is null or length(action)>80 or jsonb_typeof(data) is distinct from 'object' or length(data::text)>220000 then raise exception 'Invalid request'; end if;
  who:=require_role(array['player','editor','reviewer','organiser','admin']);
  if exists(select 1 from disabled_accounts where player=who.id) then raise exception 'Pilot account closed' using errcode='42501'; end if;
  if action='me' then return to_jsonb(who); end if;
  if action='live.join' then perform rate_limit(who.id,'room join',10); end if;
  if action not in ('live.get','home','round.get') then perform rate_limit(who.id,'api',120); end if;
  if action='bank' or action like 'question.%' or action='pack.create' or action='round.schedule' then return editorial(who,action,data); end if;
  if action like 'ai.%' then return ai_controls(who,action,data); end if;
  if action like 'season.%' or action like 'appeal.%' then return league(who,action,data); end if;
  if action like 'live.%' then return live(who,action,data); end if;
  if action like 'ops.%' or action='orders.mine' then return operations(who,action,data); end if;
  return play(who,action,data);
end $$;

revoke all on all functions in schema darbar from public, anon, authenticated;
revoke all on all tables in schema darbar from public, anon, authenticated;
