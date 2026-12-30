-- The college's semester dates, read from its public calendar page once a day and served to the apps.
-- One row. The API role gets no access; only the server itself, connected as the owner, reads and writes it.
-- Safe to run more than once.

create table if not exists campus_calendar (
  id boolean primary key default true check (id),
  terms jsonb not null default '[]' check (jsonb_typeof(terms) = 'array' and octet_length(terms::text) < 200000),
  checked_at timestamptz,
  problem text check (problem is null or char_length(problem) <= 1500),
  problem_since timestamptz,
  alerted_at timestamptz
);

insert into campus_calendar (id) values (true) on conflict do nothing;

alter table campus_calendar enable row level security;

revoke all on campus_calendar from public;
revoke all on campus_calendar from csimap_api;
