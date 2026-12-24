# Security

Please report vulnerabilities privately through
[GitHub security advisories](https://github.com/m3di/hojreh/security/advisories/new), not in a public issue.
Include the steps to reproduce and the impact you expect.

There is no release yet. Once there is, the latest version will receive security fixes.

## Accepted risks

Known and accepted for now, so there is no need to report them:

- **Restoring a backup means trusting it.** A backup holds a complete database, with accounts and settings. Import and
  restore check that it is whole and that it writes nothing outside the uploads folder, not who made it.
- **An order link works for whoever has it.** Customers have no accounts, so the key in the link is the only proof. The page
  is never cached or indexed, and other sites do not see its address.
- **There is no Content Security Policy yet.** Text is escaped and nobody can add HTML or scripts, but this second line
  of defence is missing.
