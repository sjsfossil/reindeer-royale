create table public.reindeer_rooms (
  code text primary key check (code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  host_hash text not null,
  game_number integer not null check (game_number between 0 and 15),
  pace_ms integer not null check (pace_ms between 500 and 5000 and pace_ms % 500 = 0),
  races jsonb not null check (jsonb_array_length(races) = 4),
  round integer not null default 1 check (round between 1 and 4),
  revision integer not null default 0,
  started_ms bigint,
  elapsed_ms bigint not null default 0,
  phase text not null default 'ready' check (phase in ('ready', 'running', 'paused', 'ended')),
  expires_at timestamptz not null default now() + interval '6 hours'
);

create index reindeer_rooms_expiry on public.reindeer_rooms (expires_at);

alter table public.reindeer_rooms enable row level security;
revoke all on public.reindeer_rooms from public, anon, authenticated;
grant select, insert, update, delete on public.reindeer_rooms to service_role;

create function public.reindeer_create_room(
  p_code text, p_host_hash text, p_game_number integer, p_pace_ms integer, p_races jsonb
)
returns public.reindeer_rooms
language plpgsql
security invoker
set search_path = ''
as $$
declare
  room public.reindeer_rooms;
begin
  perform pg_catalog.pg_advisory_xact_lock(185794, 1139);
  delete from public.reindeer_rooms where expires_at <= pg_catalog.now();
  if (select count(*) from public.reindeer_rooms where phase <> 'ended') >= 150 then
    raise exception using message = 'Room capacity reached', errcode = 'P0001';
  end if;
  insert into public.reindeer_rooms (code, host_hash, game_number, pace_ms, races)
  values (p_code, p_host_hash, p_game_number, p_pace_ms, p_races)
  returning * into room;
  return room;
end;
$$;

revoke execute on function public.reindeer_create_room(text,text,integer,integer,jsonb)
  from public, anon, authenticated;
grant execute on function public.reindeer_create_room(text,text,integer,integer,jsonb)
  to service_role;
