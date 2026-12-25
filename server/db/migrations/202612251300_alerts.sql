-- Messages to staff through an outside messenger. Addresses there and names of people stay in `alert_recipients`.
create table alert_channels (
  driver text primary key,
  -- The account that the shop writes as, from the last time it was asked.
  account_id text,
  account_name text,
  -- One worker at a time talks to the messenger. A crashed one loses it when the time is over.
  busy_until timestamptz,
  paused_until timestamptz,
  failures integer not null default 0,
  problem text,
  problem_since timestamptz,
  delivered_at timestamptz,
  -- Where to go on reading while somebody is being connected.
  read_after bigint
);

create table alert_recipients (
  id integer generated always as identity primary key,
  driver text not null,
  address text not null,
  target text not null check (target in ('person', 'group')),
  name text not null,
  language text not null,
  kinds text[] not null,
  -- Whether messages also name the customer, the city and the goods.
  details boolean not null default false,
  connected_at timestamptz not null default now(),
  -- Cannot be written to, until a test message arrives or it is connected again.
  unreachable_at timestamptz,
  -- Refuses messages for an unknown reason, that many times in a row. They wait and are tried again.
  refused_since timestamptz,
  refusals integer not null default 0,
  paused_until timestamptz,
  unique (driver, address)
);

create table alert_links (
  id uuid primary key default gen_random_uuid(),
  driver text not null,
  code_hash text not null unique,
  target text not null check (target in ('person', 'group')),
  language text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  recipient_id integer references alert_recipients (id) on delete set null
);

create table alerts (
  id bigint generated always as identity primary key,
  recipient_id integer not null references alert_recipients (id) on delete cascade,
  -- What happened, once per recipient.
  event text not null,
  kind text not null,
  -- References only: never names, phone numbers or addresses.
  data jsonb not null,
  at timestamptz not null,
  -- `sending` is stored before the messenger is asked, so that after a crash it is known that it may have arrived.
  state text not null default 'waiting' check (state in ('waiting', 'sending', 'sent', 'failed', 'expired', 'dropped')),
  maybe_sent boolean not null default false,
  sent_at timestamptz,
  unique (recipient_id, event)
);
create index alerts_open_idx on alerts (at) where state in ('waiting', 'sending');
create index alerts_event_idx on alerts (event);
create index alerts_at_idx on alerts (at);
