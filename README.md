# Claude Page Translator

ページのレイアウトを崩さずに、Claude でテキストだけを翻訳する Chrome 拡張（Manifest V3）です。
翻訳はこの Mac の **Claude Code**（`claude` コマンド）で行うので、APIキーは不要です。Claude Code にログインしているアカウントの利用枠を使います。

## 仕組み

```
ページ ──(テキストノード)──> content script ──> background ──(Native Messaging)──> native-host/host.js ──> claude -p
```

- `content/content.js` がページ内のテキストノードを集め、`nodeValue` だけを書き換えます。要素の追加・削除・スタイル変更はしないので、レイアウトとイベントはそのままです。原文を保持していて「元に戻す」で完全に戻ります。
- `<code>` `<pre>` `<textarea>`、入力欄、`translate="no"` / `.notranslate`、編集可能な領域の中は翻訳しません。
- テキストは最大 100 個 / 8000 文字ずつ、同時に 3 本まで送ります。
- `native-host/host.js` は Chrome から 1 回ごとに起動され、`claude -p --output-format json --json-schema ...` を実行します。ツール・MCP・設定ファイルは使わず（`--tools "" --strict-mcp-config --setting-sources ""`）、空の一時フォルダで動かし、セッションも保存しません。
- 返ってきた件数が合わないバッチは書き換えません。

## セットアップ（初回だけ）

前提: Node.js と Claude Code が入っていて、ターミナルで `claude` を一度起動してログイン済みであること。

1. Chrome で `chrome://extensions` を開き、右上の「デベロッパーモード」をオン
2. 「パッケージ化されていない拡張機能を読み込む」でこのフォルダを選ぶ（ID が `oncgpcllfhgjeecaadnniegehaoaoogn` になります）
3. ターミナルでこのフォルダに移動して実行:
   ```
   bash native-host/install.sh
   ```
4. `chrome://extensions` で拡張機能の再読み込みボタンを押す
5. 拡張機能の「詳細」から「拡張機能のオプション」を開き、「Claude Code に接続できました」と出れば準備完了
6. 翻訳したいページでツールバーのアイコンを押して「翻訳」

`install.sh` はホスト（`host.js`）を `~/Library/Application Support/ClaudePageTranslator/` にコピーして Chrome に登録します。macOS のプライバシー保護で、Chrome から起動されたプログラムは「書類」フォルダの中を読めないためです。`host.js` を変更したときやフォルダを移動したときは、`install.sh` をもう一度実行してください。登録を消すときは `bash native-host/uninstall.sh` です。
エラーのログは `~/Library/Logs/claude-page-translator.log` に残ります。

## 設定

- モデル: Sonnet（既定）/ Opus / Haiku / Claude Code の既定
- effort: low（既定）/ medium / high
- 既定の翻訳先言語

## 未対応（今後）

- 翻訳後に追加された動的コンテンツ（無限スクロールなど）
- `title` / `placeholder` / `alt` などの属性
- iframe の中
- アイコン画像
