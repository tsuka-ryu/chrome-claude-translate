const FIELDS = ["model", "effort", "targetLang"];
const DEFAULTS = { model: "sonnet", effort: "low", targetLang: "日本語" };

async function load() {
  const s = { ...DEFAULTS, ...(await chrome.storage.local.get(FIELDS)) };
  for (const f of FIELDS) document.getElementById(f).value = s[f];

  const conn = document.getElementById("conn");
  const text = document.getElementById("connText");
  const r = await chrome.runtime.sendMessage({ type: "ctc:ping" });
  if (r?.ok) {
    text.textContent = `Claude Code に接続できました（${r.claude}）`;
    conn.className = "ok";
  } else {
    text.textContent = r?.error || "Claude Code に接続できません。";
    conn.className = "ng";
  }
}

document.getElementById("save").addEventListener("click", async () => {
  const values = {};
  for (const f of FIELDS) values[f] = document.getElementById(f).value.trim();
  await chrome.storage.local.set(values);
  const saved = document.getElementById("saved");
  saved.classList.add("show");
  setTimeout(() => saved.classList.remove("show"), 1500);
});

load();
