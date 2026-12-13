#!/bin/bash
# Registers the native messaging host so the extension can reach Claude Code.
# Run once from Terminal:  bash native-host/install.sh
# Run it again after host.js changes.
set -euo pipefail

HOST_NAME="com.claude_page_translator.host"
EXT_ID="oncgpcllfhgjeecaadnniegehaoaoogn"   # fixed by the "key" in manifest.json

HERE="$(cd "$(dirname "$0")" && pwd)"

NODE_BIN="$(command -v node || true)"
CLAUDE_BIN="$(command -v claude || true)"
if [ -z "$NODE_BIN" ]; then
  echo "node が見つかりません。Node.js を入れてから再実行してください（例: brew install node）。" >&2
  exit 1
fi
if [ -z "$CLAUDE_BIN" ]; then
  echo "claude コマンドが見つかりません。Claude Code を入れて、一度 claude を起動してログインしてから再実行してください。" >&2
  exit 1
fi

# macOS privacy protection stops programs launched by Chrome from reading
# ~/Documents, ~/Desktop and ~/Downloads, so the host is copied outside them.
INSTALL_DIR="${CTC_INSTALL_DIR:-$HOME/Library/Application Support/ClaudePageTranslator}"
mkdir -p "$INSTALL_DIR"
cp "$HERE/host.js" "$INSTALL_DIR/host.js"

# Chrome starts the host with a minimal PATH, so pin absolute paths here.
RUNNER="$INSTALL_DIR/run-host.sh"
{
  echo '#!/bin/bash'
  echo "export PATH=\"$(dirname "$NODE_BIN"):$(dirname "$CLAUDE_BIN"):/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin\""
  echo "export CTC_CLAUDE_BIN=\"$CLAUDE_BIN\""
  echo "exec \"$NODE_BIN\" \"$INSTALL_DIR/host.js\" \"\$@\""
} > "$RUNNER"
chmod +x "$RUNNER" "$INSTALL_DIR/host.js"
rm -f "$HERE/run-host.sh"   # left over from older versions

if [ -n "${CTC_TARGET_DIRS:-}" ]; then
  IFS=':' read -r -a TARGETS <<< "$CTC_TARGET_DIRS"
else
  TARGETS=(
    "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
    "$HOME/Library/Application Support/Google/Chrome Beta/NativeMessagingHosts"
    "$HOME/Library/Application Support/Google/Chrome Canary/NativeMessagingHosts"
    "$HOME/Library/Application Support/Chromium/NativeMessagingHosts"
  )
fi

for dir in "${TARGETS[@]}"; do
  parent="$(dirname "$dir")"
  # Only register for browsers that are installed (their profile folder exists).
  if [ -z "${CTC_TARGET_DIRS:-}" ] && [ ! -d "$parent" ]; then continue; fi
  mkdir -p "$dir"
  cat > "$dir/$HOST_NAME.json" <<JSON
{
  "name": "$HOST_NAME",
  "description": "Claude Page Translator: runs Claude Code to translate page text",
  "path": "$RUNNER",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXT_ID/"]
}
JSON
  echo "登録しました: $dir/$HOST_NAME.json"
done

echo
echo "ホスト: $INSTALL_DIR"
echo "node:   $NODE_BIN"
echo "claude: $CLAUDE_BIN"
echo "完了しました。chrome://extensions で拡張機能を再読み込みしてください。"
