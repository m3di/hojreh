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

## Releases

1. On a branch, run `npm run release -- 0.2.0` (or `0.2.0-rc.1`). It moves what is under *Unreleased* in the changelog to
   the new version, sets the version everywhere, and marks the migrations as released. Read the changes and merge them.
2. Tag that commit on `main`, and push the tag: `git tag v0.2.0 && git push origin v0.2.0`.

The workflow refuses a tag that does not fit. For each architecture it pushes an image without a name, downloads it again,
tests it, and upgrades filled shops from the two releases before it and back, with the `compose.yaml` of those releases.
Only those same images then get the version's name, and the release its notes, which say when `compose.yaml` changed and how
far back one can go. Last, `latest` and the minor version move, only with finished releases and never back. If publishing
fails, fix the cause and run the failed jobs again. If a check fails, fix it and release the next number: do not move a tag.

`latest` is what servers follow, so a finished release reaches everybody. Try a candidate such as `0.2.0-rc.1` first when unsure.

## Guidelines

- Open an issue before a large change.
- Keep pull requests to one subject, and update the documentation with the behaviour.
- Test what you change. Money, stock, permissions and drivers always need tests.
- Interface changes must work in RTL and LTR, light and dark, on mobile, and by keyboard.
- Stay within the [performance budgets](docs/performance.md).
- Never commit credentials or real customer data.
- Record decisions that are hard to reverse in `docs/decisions/`.

Contributions are licensed under the [MIT license](LICENSE). Be respectful, and discuss the work, not the person.
