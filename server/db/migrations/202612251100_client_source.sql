-- Keyed hash of the network that registered a client, so that a flood from one of them pushes out only its own.
alter table oauth_clients add column source text;
