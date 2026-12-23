-- Programs that registered themselves for sign-in (RFC 7591). Clients with a metadata document are not stored.
create table oauth_clients (
  id text primary key,
  name text not null,
  redirect_uris jsonb not null,
  created_at timestamptz not null default now()
);

-- One agent that a staff member let in, by sign-in or with a personal token.
create table mcp_connections (
  id text primary key,
  staff_id uuid not null references staff (id) on delete cascade,
  kind text not null check (kind in ('oauth', 'token')),
  client_id text,
  name text not null,
  scopes jsonb not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create index mcp_connections_staff_id_idx on mcp_connections (staff_id);
create index mcp_connections_client_id_idx on mcp_connections (client_id);

create table oauth_codes (
  code_hash text primary key,
  staff_id uuid not null references staff (id) on delete cascade,
  client_id text not null,
  client_name text not null,
  redirect_uri text not null,
  code_challenge text not null,
  resource text not null,
  scopes jsonb not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  -- What the code was exchanged for, so that a second use can end it.
  connection_id text references mcp_connections (id) on delete cascade
);
create index oauth_codes_expires_at_idx on oauth_codes (expires_at);

create table mcp_tokens (
  token_hash text primary key,
  connection_id text not null references mcp_connections (id) on delete cascade,
  kind text not null check (kind in ('access', 'refresh', 'personal')),
  resource text not null,
  expires_at timestamptz not null,
  -- Counts the refreshes of a connection. Two refresh tokens of one generation came from simultaneous refreshes.
  generation integer not null default 0,
  -- Refresh tokens work once. A used one is kept until it expires, to notice a second use.
  used_at timestamptz
);
create index mcp_tokens_connection_id_idx on mcp_tokens (connection_id);
create index mcp_tokens_expires_at_idx on mcp_tokens (expires_at);

create table approvals (
  id text primary key,
  operation text not null,
  -- Encrypted: the input as it was sent, and a fingerprint of what it would change.
  request text not null,
  -- Safe to show: secrets and personal data are already removed.
  changes jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'stale', 'failed')),
  connection_id text not null references mcp_connections (id) on delete cascade,
  staff_id uuid not null references staff (id) on delete cascade,
  requested_by text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  decided_at timestamptz,
  decided_by text,
  error jsonb
);
create index approvals_created_at_idx on approvals (created_at);
create index approvals_connection_id_idx on approvals (connection_id);

create table theme_previews (
  token_hash text primary key,
  staff_id uuid references staff (id) on delete cascade,
  connection_id text references mcp_connections (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index theme_previews_expires_at_idx on theme_previews (expires_at);
