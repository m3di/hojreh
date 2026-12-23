create table staff (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text not null,
  password_hash text not null,
  role text not null check (role in ('owner', 'manager', 'editor')),
  created_at timestamptz not null default now(),
  disabled_at timestamptz
);
create unique index staff_email_key on staff (lower(email));

create table sessions (
  token_hash text primary key,
  staff_id uuid not null references staff (id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_staff_id_idx on sessions (staff_id);
create index sessions_expires_at_idx on sessions (expires_at);

-- One row that outlives staff accounts: once setup is completed it never opens again.
create table installation (
  id smallint primary key default 1 check (id = 1),
  setup_completed_at timestamptz
);
insert into installation (id) values (1);

create table settings (
  id smallint primary key default 1 check (id = 1),
  doc jsonb not null,
  revision integer not null,
  updated_at timestamptz not null default now()
);

create table theme_draft (
  id smallint primary key default 1 check (id = 1),
  doc jsonb not null,
  revision integer not null,
  updated_at timestamptz not null default now()
);

-- The highest version is the live theme.
create table theme_versions (
  version integer primary key,
  doc jsonb not null,
  note text,
  published_at timestamptz not null default now(),
  published_by uuid references staff (id) on delete set null
);

-- No foreign keys: history must survive the things it describes.
create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  operation text not null,
  target text not null,
  actor_type text not null,
  staff_id uuid,
  connection_id text,
  actor_label text not null,
  before jsonb,
  after jsonb
);
create index audit_log_target_idx on audit_log (target, id);

create table secrets (
  name text primary key,
  ciphertext text not null,
  updated_at timestamptz not null default now()
);

create table driver_settings (
  kind text not null,
  driver text not null,
  enabled boolean not null default false,
  settings jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (kind, driver)
);
