// Content script. Injected on demand from the popup.
// Layout safety: we only change Text node values (nodeValue). No element is
// added, removed, re-parented or restyled, so CSS and event listeners stay as they are.

(() => {
  if (window.__ctcLoaded) return;
  window.__ctcLoaded = true;

  const SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA", "INPUT", "SELECT",
    "OPTION", "CODE", "PRE", "KBD", "SAMP", "VAR", "SVG", "MATH", "CANVAS", "IFRAME",
  ]);
  const BATCH_MAX_ITEMS = 60;
  const BATCH_MAX_CHARS = 6000;
  const CONCURRENCY = 3;

  // Original text per node, so "restore" puts back exactly what was there.
  const originals = new Map(); // Text -> string
  let state = "idle"; // idle | translating | translated
  let cancelled = false;
  let skipped = 0;

  function isSkippable(el) {
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      if (SKIP_TAGS.has(e.tagName)) return true;
      if (e.isContentEditable) return true;
      if (e.getAttribute && (e.getAttribute("translate") === "no" || e.classList?.contains("notranslate"))) {
        return true;
      }
    }
    return false;
  }

  function collectTextNodes(root) {
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const v = node.nodeValue;
        if (!v || !/\p{L}/u.test(v)) return NodeFilter.FILTER_REJECT; // no letters at all
        if (originals.has(node)) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent || isSkippable(parent)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  }

  // Keep the node's leading/trailing whitespace so inline spacing between
  // <a>, <b>, etc. stays the same after translation.
  function splitWhitespace(s) {
    const m = s.match(/^(\s*)([\s\S]*?)(\s*)$/);
    return { lead: m[1], core: m[2], trail: m[3] };
  }

  function makeBatches(items) {
    const batches = [];
    let cur = [];
    let chars = 0;
    for (const it of items) {
      if (cur.length && (cur.length >= BATCH_MAX_ITEMS || chars + it.core.length > BATCH_MAX_CHARS)) {
        batches.push(cur);
        cur = [];
        chars = 0;
      }
      cur.push(it);
      chars += it.core.length;
    }
    if (cur.length) batches.push(cur);
    return batches;
  }

  async function runBatch(batch, targetLang) {
    const res = await chrome.runtime.sendMessage({
      type: "ctc:translate",
      texts: batch.map((b) => b.core),
      targetLang,
    });
    if (!res?.ok) throw new Error(res?.error || "不明なエラー");
    if (cancelled) return;
    res.translations.forEach((t, i) => {
      if (typeof t !== "string") { skipped++; return; } // Claude left this one out
      const { node, lead, trail, original } = batch[i];
      if (!node.isConnected || node.nodeValue !== original) return; // page changed it meanwhile
      originals.set(node, original);
      node.nodeValue = lead + t + trail;
    });
  }

  async function translatePage(targetLang, report) {
    if (state === "translating") return { ok: false, error: "翻訳中です。" };
    state = "translating";
    cancelled = false;
    skipped = 0;

    const items = collectTextNodes(document.body).map((node) => {
      const original = node.nodeValue;
      return { node, original, ...splitWhitespace(original) };
    });
    const batches = makeBatches(items);
    let done = 0;
    const errors = [];
    report({ done, total: batches.length });

    let next = 0;
    async function worker() {
      while (next < batches.length && !cancelled) {
        const batch = batches[next++];
        try {
          await runBatch(batch, targetLang);
        } catch (e) {
          errors.push(String(e.message || e));
        }
        done++;
        report({ done, total: batches.length });
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batches.length) }, worker));

    state = originals.size ? "translated" : "idle";
    return { ok: errors.length === 0, nodes: items.length - skipped, skipped, error: errors[0] };
  }

  function restorePage() {
    cancelled = true;
    for (const [node, original] of originals) {
      if (node.isConnected) node.nodeValue = original;
    }
    originals.clear();
    state = "idle";
    return { ok: true };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "ctc:start") {
      const report = (p) => chrome.runtime.sendMessage({ type: "ctc:progress", ...p }).catch(() => {});
      translatePage(msg.targetLang, report).then(sendResponse);
      return true;
    }
    if (msg?.type === "ctc:restore") {
      sendResponse(restorePage());
      return false;
    }
    if (msg?.type === "ctc:status") {
      sendResponse({ state });
      return false;
    }
    return false;
  });
})();
