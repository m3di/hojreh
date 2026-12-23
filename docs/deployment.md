# Running a server

One container for the shop and one for PostgreSQL, behind a reverse proxy that adds HTTPS. `compose.yaml` and
`.env.example` show every setting.

## Machine

- **Processor:** 64-bit ARM, or Intel and AMD with **x86-64-v2** (SSE4.2), which is anything since about 2011. The
  image library needs it, and the shop does not start without it. Some virtual servers hide it: the start then
  fails with a message about x86-64-v2, and setting the machine's CPU type to `host` helps. To check:
  `grep -c sse4_2 /proc/cpuinfo` must not print 0.
- **Memory:** 2 GB is enough. At most two images are unpacked at a time; the other uploads wait on disk.
- **Disk:** uploads are refused when less than 500 MB would stay free, so that the database can keep writing.

## Reverse proxy

Images may have 25 MB and videos 200 MB. Upload requests can last up to an hour, but not stand still for more than
three minutes. A proxy has limits of its own, and nginx refuses more than 1 MB unless told otherwise:

```nginx
location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
location = /api/panel/media {
  proxy_pass http://127.0.0.1:3000;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  client_max_body_size 201m;
  client_body_timeout 180s;
  # Pass the file on as it arrives, not after storing it a second time.
  proxy_request_buffering off;
  proxy_read_timeout 300s;
}
```

Caddy has no such limit by default. Traefik ends requests after 60 seconds unless the entry point's
`transport.respondingTimeouts.readTimeout` is raised. A CDN in front may have its own limit, often 100 MB.

## After a crash

The next start removes unfinished uploads. Migrations run in one transaction, so a failed one changes nothing.
