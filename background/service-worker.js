// Background service worker. Passes page text to the native host, which runs
// Claude Code (`claude -p`) on this Mac with the account you are signed in to.
// No API key is stored anywhere.

const HOST_NAME = "com.claude_page_translator.host";

const DEFAULT_SETTINGS = {
  model: "sonnet",
  effort: "low",
  targetLang: "日本語",
};

async function getSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return { ...DEFAULT_SETTINGS, ...stored };
}

function sendToHost(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendNativeMessage(HOST_NAME, message, (res) => {
      const err = chrome.runtime.lastError;
      if (err) {
        const notFound = /not found|forbidden/i.test(err.message || "");
        reject(new Error(
          notFound
            ? "Claude Code との接続が見つかりません。native-host/install.sh を実行してから拡張機能を再読み込みしてください。"
            : `Claude Code との接続に失敗しました: ${err.message}`
        ));
        return;
      }
      resolve(res);
    });
  });
}

async function translateBatch(texts, targetLang) {
  const s = await getSettings();
  const res = await sendToHost({
    type: "translate",
    texts,
    targetLang: targetLang || s.targetLang,
    model: s.model,
    effort: s.effort,
  });
  if (!res?.ok) throw new Error(res?.error || "不明なエラー");
  if (!Array.isArray(res.translations) || res.translations.length !== texts.length) {
    throw new Error("翻訳の返答が壊れています。");
  }
  return res.translations; // null = could not be translated, leave the original
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "ctc:translate") {
    translateBatch(msg.texts, msg.targetLang)
      .then((translations) => sendResponse({ ok: true, translations }))
      .catch((err) => sendResponse({ ok: false, error: String(err.message || err) }));
    return true;
  }
  if (msg?.type === "ctc:getSettings") {
    getSettings().then(sendResponse);
    return true;
  }
  if (msg?.type === "ctc:ping") {
    sendToHost({ type: "ping" })
      .then((r) => sendResponse({ ok: !!r?.ok, claude: r?.claude }))
      .catch((e) => sendResponse({ ok: false, error: String(e.message || e) }));
    return true;
  }
  return false;
});
