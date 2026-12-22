# Working in this repository

Read the document in `docs/` for the area you are changing. If code and document disagree, fix one of them
in the same change.

- All writes go through operations (`docs/architecture.md`). The panel and MCP never touch the database directly.
- Money is an integer with a currency. Payment results are verified on the server and applied once.
- MCP never exposes secrets, staff accounts, SQL or code, and never approves drafts.
- Use logical CSS properties and color roles, never `left`/`right` or raw colors in components.
- No hard-coded interface text: add it to the Persian and English message files.
- Reserve space for anything that loads late. Animate only `transform` and `opacity`.
- No runtime dependency on a foreign service: fonts and assets are self-hosted.
- This repository is public. Never commit credentials, private hostnames or customer data.
