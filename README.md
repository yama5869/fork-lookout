# fork-lookout

[日本語](README.ja.md)

Tells you when the upstream of your GitHub forks ships a release, moves ahead,
or is abandoned, and which other forks are still being worked on. Also tells you
when a pull request you sent to others gets a reply, is merged, or needs your
attention, when someone replies to an issue you opened, and about new releases
of any other repository you name.

```
Needs your attention:

* someone/library#34 Read the settings as UTF-8
    open https://github.com/someone/library/pull/34
    checks failed: test (windows-latest)

  yama5869/uYouPlus <- qnblackcat/uYouPlus
    up to date
    latest release: v19.08.2-3.0.3 2024-02-27 https://github.com/qnblackcat/uYouPlus/releases/tag/v19.08.2-3.0.3
    upstream is archived (no longer developed)
    still active forks of it:
      arichornlover/uYouEnhanced (3483 stars, last push 2026-12-24)
      ...

Your pull requests to others:

* someone/project#12 Fix a typo
    merged https://github.com/someone/project/pull/12
    approved by octocat (maintainer): https://github.com/someone/project/pull/12#pullrequestreview-1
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

The first run remembers where things stand. After that, forks, pull
requests and issues with news are marked with `*`, and `--new` shows only those.

| Option | |
|---|---|
| `--new` | only what has news since the last run |
| `--peek` | do not remember this run |
| `--user <login>` | check someone else's public forks, pull requests and issues, or the forks of an organization |
| `--watch <owner/name>` | also watch this repository, which need not be a fork of yours; repeat it for more |
| `--json` | print JSON, with `forks`, `pulls`, `issues` and `repos` |
| `--discord` | also post to the Discord webhook in `DISCORD_WEBHOOK_URL` |
| `--lang <en\|ja>` | output language |
| `--state <file>` | where to remember the last run (default `~/.fork-lookout/state.json`) |

News means a new release, more commits behind than last time, an upstream
that was archived or disappeared, a reply or review from someone else on one of
your pull requests or issues, or one that was merged, closed or reopened. For a repository
named with `--watch`, it means a new release, or that it was archived or disappeared.
Comments by bots are not news.

An open pull request needs your attention when a check failed, when it conflicts
with the branch it should be merged into, or when a maintainer asked for changes and
you have not pushed since. Checks that were cancelled or wait for approval do not count.

## Get the news in Discord

No server needed: GitHub Actions runs it for you every day.

1. In Discord, open the channel's settings, then Integrations, Webhooks, and
   copy the URL of a new webhook. Anyone who has this URL can post to the channel.
2. In a GitHub repository of yours, open Settings, Secrets and variables,
   Actions, and save the URL as a secret named `DISCORD_WEBHOOK_URL`.
3. Add `.github/workflows/fork-lookout.yml` to that repository:

```yaml
name: fork-lookout
on:
  schedule:
    - cron: '23 0 * * *' # every day at 00:23 UTC
  workflow_dispatch:
permissions:
  contents: read
jobs:
  lookout:
    runs-on: ubuntu-latest
    steps:
      - uses: yama5869/fork-lookout@v0.5.0
        with:
          discord-webhook-url: ${{ secrets.DISCORD_WEBHOOK_URL }}
```

4. Start it once from the Actions tab. The channel gets a message saying how many
   forks, open pull requests and open issues are being watched.

It posts all the news except new commits alone, because a busy upstream has some
every day. Private repositories are never posted. Replies are linked, not quoted.

Replies arrive with the next run, so up to a day late. For replies within
minutes, use GitHub's own notifications.

To also hear about repositories you have not forked, list them under `with`:

```yaml
          watch: |
            cli/cli
            nodejs/node
```

Other inputs: `user` (default: the owner of the repository), `lang` (`en` or
`ja`) and `github-token`.

What was already posted is kept in the Actions cache, which GitHub deletes after
7 days without a run. The next run then starts over, and news from the gap is
not posted. GitHub also stops scheduled workflows in public repositories that
have had no activity for 60 days.

## Good to know

- Only default branches are compared.
- "Still active forks" are candidates, not recommendations. They have at least
  one star and were pushed to after the upstream was archived. Look at the code
  before you trust one.
- Of your pull requests, the 50 most recently updated ones in repositories you do
  not own are looked at, with the last 20 comments, 20 reviews and 100 checks of
  each. The same goes for your issues and their last 20 comments.
- "(maintainer)" means that GitHub shows the person as an owner, member or
  collaborator, or that they reviewed with the right to push or merged a pull request
  of yours there. GitHub hides many memberships, so a maintainer can appear without it.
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
