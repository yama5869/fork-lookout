# fork-lookout

[English](README.md)

GitHub でフォークしたリポジトリについて、フォーク元の新しいリリース、更新の遅れ、
開発終了を知らせます。開発が終わっていたら、今も動いている別のフォークも探します。
他の人のリポジトリに出した PR への返事やマージ、対応が必要になったこと、
出した Issue への返事も知らせます。
フォークしていないリポジトリも、名前を指定すれば新しいリリースを知らせます。

GitHub からは読み取るだけです。同期、マージ、削除はしません。

## 使い方

[Node.js](https://nodejs.org) 22 以上が必要です。[GitHub CLI](https://cli.github.com) で
ログインしておくか（`gh auth login`）、`GH_TOKEN` にトークンを設定してください。

```sh
git clone https://github.com/yama5869/fork-lookout
cd fork-lookout
node bin/fork-lookout.js
```

初回は今の状態を記録します。2 回目からは、動きがあったフォーク、PR、Issue に `*` が付きます。

| オプション | |
|---|---|
| `--new` | 前回から動きがあったものだけ表示 |
| `--peek` | 今回の結果を記録しない |
| `--user <ログイン名>` | 他の人の公開フォーク、PR、Issue、または組織（Organization）のフォークを調べる |
| `--watch <所有者/名前>` | フォークしていないリポジトリも見張る（複数なら繰り返し指定） |
| `--json` | JSON で出力（`forks`、`pulls`、`issues`、`repos`） |
| `--discord` | `DISCORD_WEBHOOK_URL` の Discord Webhook にも通知 |
| `--lang <en\|ja>` | 表示する言語 |
| `--state <ファイル>` | 記録の保存先（既定は `~/.fork-lookout/state.json`） |

## Discord に通知する

サーバーは不要です。GitHub Actions が毎日自動で実行します。

1. Discord でチャンネルの設定を開き、「連携サービス」→「ウェブフック」で新しいウェブフックを
   作って URL をコピーします。この URL を知っている人は誰でも投稿できるので、公開しないでください。
2. 自分の GitHub リポジトリの Settings → Secrets and variables → Actions で、URL を
   `DISCORD_WEBHOOK_URL` という名前のシークレットとして保存します。
3. そのリポジトリに `.github/workflows/fork-lookout.yml` を追加します。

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
          lang: ja
```

4. Actions タブから一度実行します。見張っているフォーク、PR、Issue の数がチャンネルに届けば成功です。

通知するのは、フォーク元の新しいリリース、アーカイブ、削除と、自分の PR への返事、レビュー、
マージ、クローズ、再開、自分の Issue への返事、クローズ、再開です。コミットが増えただけでは通知しません。非公開のリポジトリも通知しません。
返事の本文は載せず、リンクだけを送ります。ボットのコメントは知らせません。

受付中の PR が次のどれかになると、「対応が必要です」として先頭に出します。

- 自動チェックが失敗した（中止されたものと、承認待ちのものは数えません）
- 取り込み先と衝突した
- 管理者が修正を求めていて、そのあとまだ push していない

フォークしていないリポジトリも見張るには、`with` の下に並べます。新しいリリース、アーカイブ、
削除を通知します。

```yaml
          watch: |
            cli/cli
            nodejs/node
```

返事は次の実行時に届くので、最大で 1 日ほど遅れます。すぐ知りたい場合は GitHub の通知を
使ってください。

通知済みの記録は Actions のキャッシュに保存します。7 日間実行がないと GitHub が記録を消すため、
その間の動きは通知されません。また、公開リポジトリで 60 日間活動がないと、GitHub は定期実行を
止めます。

## 注意

- 「管理者の」と付くのは、GitHub で所有者、メンバー、共同作業者と表示される人と、書き込み権限を持って
  レビューした人、あなたの PR をマージした人です。GitHub は所属を隠すことが多いので、管理者でも
  付かないことがあります。
- 比べるのはデフォルトブランチだけです。
- 「今も動いている別のフォーク」は候補であって、おすすめではありません。スターが 1 つ以上あり、
  フォーク元のアーカイブ後に push されたものを表示します。使う前に中身を確認してください。
- PR は、自分のもの以外のリポジトリに出したうち、最近更新された 50 件を調べます。コメントと
  レビューは、それぞれ新しい 20 件までです。
- リリースは、フォーク元ごとに新しく作られた 10 件までを調べます。

## ライセンス

MIT
