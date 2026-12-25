# Connecting an agent

Any agent that supports MCP over HTTP can manage a shop. Its address is the shop's address with `/mcp`, such as
`https://shop.example/mcp`. The panel shows it under **Connections**, with the same steps.

You need an account in the panel. The agent can never do more than you can, and you choose what it may do.

## Claude on the web, desktop or phone

The shop must be reachable from the internet over HTTPS.

1. In Claude's settings, open the connectors and add a custom connector.
2. Paste the address and choose **Connect**.
3. The shop's panel opens. Sign in, read what is asked, and allow it.

In a Team or Enterprise organization, an owner adds the connector first; then each person connects.

## Claude Code

```sh
claude mcp add --transport http shop https://shop.example/mcp
```

Then enter `/mcp` in Claude Code and sign in.

## ChatGPT

Where your plan allows adding a custom MCP server, enter the address as its server URL, keep **OAuth**, and create it. The shop's
panel opens; sign in and allow it. Version 0.2.0 and older refuse ChatGPT, unless you choose dynamic client registration (DCR) under its
advanced sign-in settings.

## Agents without sign-in

Create a personal token in the panel under **Connections**. It is shown once. The agent sends it with every request:

```
Authorization: Bearer hojreh_pat_…
```

Treat the token like a password. Use this too when an agent returns to an address that is neither `https` nor on your
own computer, such as `app://…`: the shop refuses those.

## First steps

- Say “Help me set up my shop”, or choose the prompt `setup_shop`.
- Changes to the look go to a draft. Ask for a preview link, and look at it on a phone too.
- When the agent asks to publish, decide in the panel under **Approvals**.

## When it does not work

| What you see | What to do |
|---|---|
| The agent asks you to sign in again | The access has expired or was ended, or the shop's address changed. Connect again |
| A tool is missing or refused as `forbidden` | The connection may not do it, or your role changed. Connect again and allow more, or ask an owner |
| Requests from web pages are not accepted | The agent runs inside a web page. Use one that connects from a program or a server |
| The panel does not know the app | Remove the connection in the agent and add it again |
| Nothing connects | `HOJREH_URL` must be exactly the address people open, including `https://` |

To end an agent's access, choose **End access** under **Connections**. It stops at once.
