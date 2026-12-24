-- Addresses where an agent sends files from its own computer. Each stores one file, and ends with its connection.
create table media_uploads (
  token_hash text primary key,
  connection_id text not null references mcp_connections (id) on delete cascade,
  kind text not null check (kind in ('image', 'video')),
  -- What the agent said about the file: name, description, poster.
  details jsonb not null default '{}',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  -- The item that the file became. Kept so that whoever lost the answer can still learn it.
  media_ref text
);
create index media_uploads_connection_id_idx on media_uploads (connection_id);
create index media_uploads_expires_at_idx on media_uploads (expires_at);
