# MCP

The MCP endpoint lets a shop's staff connect their own agent. Hojreh does not include or require a model.

## Access levels

| Level | Behaviour | Examples |
|---|---|---|
| **Direct** | Applied at once, versioned, can be undone | Edit a product, stock, category order, suspend ordering |
| **Approval** | Saved as a draft with a preview; a person approves in the panel | Publish a theme, bulk price changes, deletion, refunds, messages to many customers |
| **Never** | Not available through MCP | Payment keys and other secrets, staff accounts and roles, the audit log, SQL, code, approving a draft |

Approval happens only in the panel, by a signed-in person. An agent cannot approve its own draft.

## Safety

- Each connection belongs to a staff member and has scopes no wider than that person's role.
- Access can be revoked in the panel, and calls are rate limited.
- Every call is logged with who, which agent, and before/after values.
- Customer personal data needs its own scope, off by default.
- Text written by customers, such as reviews and order notes, is marked as untrusted data in results.
  Because that marking cannot stop prompt injection by itself, risky actions still need approval.

## Tool design

- Tools follow tasks ("feature this category on the homepage"), not database tables.
- Lists are short and paged; details are fetched by reference.
- Errors say what was wrong and what would be accepted.
- Theme, section and driver schemas are readable, so an agent can discover the options.
- A guided setup prompt takes a new install to a presentable shop.
