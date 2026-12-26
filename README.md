# fork-lookout

[日本語](README.ja.md)

Tells you when the upstream of your GitHub forks ships a release, moves ahead,
or is abandoned, and which other forks are still being worked on.

```
  yama5869/uYouPlus <- qnblackcat/uYouPlus
    up to date
    latest release: v19.08.2-3.0.3 2024-02-27 https://github.com/qnblackcat/uYouPlus/releases/tag/v19.08.2-3.0.3
    upstream is archived (no longer developed)
    still active forks of it:
      arichornlover/uYouEnhanced (3483 stars, last push 2026-12-24)
      ...

  yama5869/YTMusicUltimate <- dayanch96/YTMusicUltimate
    2 commits behind
    latest release: v2.4.1 2026-03-19 https://github.com/dayanch96/YTMusicUltimate/releases/tag/v2.4.1
```

It only reads from GitHub: it never syncs, merges or deletes anything.

## Use

You need [Node.js](https://nodejs.org) 22 or later, and either the
[GitHub CLI](https://cli.github.com) signed in (`gh auth login`) or a token in
`GH_TOKEN`. There are no other dependencies.

```sh
git clone https://github.com/yama5869/fork-lookout
cd fork-lookout
node bin/fork-lookout.js
```

The first run remembers where things stand. After that, forks with news are
marked with `*`, and `--new` shows only those.

| Option | |
|---|---|
| `--new` | only forks with news since the last run |
| `--peek` | do not remember this run |
| `--user <login>` | check someone else's public forks |
| `--json` | print JSON |
| `--lang <en\|ja>` | output language |
| `--state <file>` | where to remember the last run (default `~/.fork-lookout/state.json`) |

News means a new release, more commits behind than last time, or an upstream
that was archived or disappeared.

## Good to know

- Only default branches are compared.
- "Still active forks" are candidates, not recommendations. They have at least
  one star and were pushed to after the upstream was archived. Look at the code
  before you trust one.
- At most the 10 most recently created releases of each upstream are looked at.

## Similar tools

- [fork-feed](https://github.com/Dodai0419/fork-feed) lists the upstream
  commits you have not seen yet.
- [fork-janitor](https://github.com/kamalesh404/fork-janitor) helps you decide
  which forks to delete.

## Development

`npm test` runs the command against a fake GitHub server; no token is needed.

## License

MIT
