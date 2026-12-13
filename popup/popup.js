const $ = (id) => document.getElementById(id);

function setStatus(text, kind = "") {
  $("status").textContent = text;
  $("status").className = kind;
}

function setProgress(done, total) {
  $("progress").classList.toggle("show", total > 0 && done < total);
  $("bar").style.width = total ? `${Math.round((done / total) * 100)}%` : "0";
}

function setBusy(busy) {
  $("translate").disabled = busy;
  $("translate").textContent = busy ? "翻訳中…" : "ページを翻訳";
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function ensureContentScript(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["content/content.js"] });
}

async function init() {
  const s = await chrome.runtime.sendMessage({ type: "ctc:getSettings" });
  $("lang").value = s.targetLang || "日本語";
  const ping = await chrome.runtime.sendMessage({ type: "ctc:ping" });
  if (ping?.ok) {
    $("dot").className = "dot ok";
    $("connText").textContent = "Claude Code 接続済み";
  } else {
    $("dot").className = "dot ng";
    $("connText").textContent = "未接続";
    setStatus(ping?.error || "Claude Code に接続できません。", "error");
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "ctc:progress") {
    setProgress(msg.done, msg.total);
    setStatus(`翻訳中… ${msg.done} / ${msg.total}`);
  }
});

$("translate").addEventListener("click", async () => {
  const tab = await activeTab();
  const targetLang = $("lang").value.trim() || "日本語";
  await chrome.storage.local.set({ targetLang });
  try {
    await ensureContentScript(tab.id);
  } catch (e) {
    setStatus("このページでは使えません（Chrome の内部ページなど）。", "error");
    return;
  }
  setBusy(true);
  setStatus("翻訳を始めます…");
  const res = await chrome.tabs.sendMessage(tab.id, { type: "ctc:start", targetLang });
  setBusy(false);
  setProgress(0, 0);
  if (res?.ok) {
    const note = res.skipped ? `、${res.skipped} 箇所は原文のまま` : "";
    setStatus(`完了しました（${res.nodes} 箇所${note}）`, "ok");
  }
  else setStatus(`一部失敗しました: ${res?.error || "不明なエラー"}`, "error");
});

$("restore").addEventListener("click", async () => {
  const tab = await activeTab();
  try {
    await ensureContentScript(tab.id);
    await chrome.tabs.sendMessage(tab.id, { type: "ctc:restore" });
    setProgress(0, 0);
    setStatus("元に戻しました", "ok");
  } catch {
    setStatus("このページでは使えません。", "error");
  }
});

$("options").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

init();
