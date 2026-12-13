#!/bin/bash
# Removes the native messaging host registration and its installed files.
set -euo pipefail
HOST_NAME="com.claude_page_translator.host"
for dir in \
  "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts" \
  "$HOME/Library/Application Support/Google/Chrome Beta/NativeMessagingHosts" \
  "$HOME/Library/Application Support/Google/Chrome Canary/NativeMessagingHosts" \
  "$HOME/Library/Application Support/Chromium/NativeMessagingHosts"; do
  if [ -f "$dir/$HOST_NAME.json" ]; then
    rm "$dir/$HOST_NAME.json"
    echo "削除しました: $dir/$HOST_NAME.json"
  fi
done
rm -rf "$HOME/Library/Application Support/ClaudePageTranslator"
rm -f "$(cd "$(dirname "$0")" && pwd)/run-host.sh"
echo "ホストのファイルを削除しました。"
