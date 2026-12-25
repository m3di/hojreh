-- Writes that were sent with a request id, so that sending one again after a lost answer does not repeat it. Written in
-- the transaction of the write itself. Rows are deleted after a day; see server/operations/request-id.ts.
create table requests (
  owner text not null,
  -- Hashes: neither the id nor what was sent can be read from here.
  id text not null,
  operation text not null,
  input text not null,
  -- The answer, unless it held a secret.
  result jsonb,
  withheld boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (owner, id)
);
create index requests_created_at_idx on requests (created_at);
