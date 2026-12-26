# fork-lookout

[English](README.md)

GitHub でフォークしたリポジトリについて、フォーク元の新しいリリース、更新の遅れ、
開発終了を知らせます。開発が終わっていたら、今も動いている別のフォークも探します。

GitHub からは読み取るだけです。同期、マージ、削除はしません。

## 使い方

[Node.js](https://nodejs.org) 22 以上が必要です。[GitHub CLI](https://cli.github.com) で
ログインしておくか（`gh auth login`）、`GH_TOKEN` にトークンを設定してください。

```sh
git clone https://github.com/yama5869/fork-lookout
cd fork-lookout
node bin/fork-lookout.js
```

初回は今の状態を記録します。2 回目からは、動きがあったフォークに `*` が付きます。

| オプション | |
|---|---|
| `--new` | 前回から動きがあったフォークだけ表示 |
| `--peek` | 今回の結果を記録しない |
| `--user <ログイン名>` | 他の人の公開フォークを調べる |
| `--json` | JSON で出力 |
| `--lang <en\|ja>` | 表示する言語 |
| `--state <ファイル>` | 記録の保存先（既定は `~/.fork-lookout/state.json`） |

## 注意

- 比べるのはデフォルトブランチだけです。
- 「今も動いている別のフォーク」は候補であって、おすすめではありません。スターが 1 つ以上あり、
  フォーク元のアーカイブ後に push されたものを表示します。使う前に中身を確認してください。
- リリースは、フォーク元ごとに新しく作られた 10 件までを調べます。

## ライセンス

MIT
