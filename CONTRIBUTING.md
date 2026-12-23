# Contributing

Hojreh is at an early stage, so comments on the [documents](docs/) and [roadmap](ROADMAP.md) are as useful as code.

## Setup

You need Node.js 24.15 or newer. Docker and PostgreSQL are not needed.

```sh
npm ci
npm run dev
```

Open <http://localhost:5173>. The first start prints a one-time token in the terminal: use it at
`/panel/setup` to create the owner. Data is kept in `.data/`; delete that folder to start over. Set
`DATABASE_URL` to use your own PostgreSQL 18 instead.

Before a pull request, run `npm run lint`, `npm run typecheck` and `npm test`. After changing the server or the
build, also run `npm run build && npm run smoke`, which uses the built server over HTTP. The tests start their
own throwaway PostgreSQL.

## Guidelines

- Open an issue before a large change.
- Keep pull requests to one subject, and update the documentation with the behaviour.
- Test what you change. Money, stock, permissions and drivers always need tests.
- Interface changes must work in RTL and LTR, light and dark, on mobile, and by keyboard.
- Stay within the [performance budgets](docs/performance.md).
- Never commit credentials or real customer data.
- Record decisions that are hard to reverse in `docs/decisions/`.

Contributions are licensed under the [MIT license](LICENSE). Be respectful, and discuss the work, not the person.
