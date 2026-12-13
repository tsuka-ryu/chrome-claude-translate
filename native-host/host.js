#!/usr/bin/env node
// Chrome native messaging host.
// Chrome starts this once per request, sends one JSON message on stdin
// (4-byte little-endian length + UTF-8 JSON), and reads one reply on stdout.
// We translate by running Claude Code headless (`claude -p`), so the request
// uses the account you are already signed in to in Claude Code. No API key.

const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const CLAUDE_BIN = process.env.CTC_CLAUDE_BIN || "claude";
const TIMEOUT_MS = 180_000;
const LOG = path.join(os.homedir(), "Library", "Logs", "claude-page-translator.log");

function log(...args) {
  try {
    fs.mkdirSync(path.dirname(LOG), { recursive: true });
    fs.appendFileSync(LOG, `[${new Date().toISOString()}] ${args.join(" ")}\n`);
  } catch {}
}

function readMessage() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.on("data", (c) => {
      chunks.push(c);
      const buf = Buffer.concat(chunks);
      if (buf.length >= 4) {
        const len = buf.readUInt32LE(0);
        if (buf.length >= 4 + len) {
          resolve(JSON.parse(buf.subarray(4, 4 + len).toString("utf8")));
        }
      }
    });
    process.stdin.on("end", () => reject(new Error("stdin closed before a full message arrived")));
  });
}

// Resolves only once the whole reply has been handed to the OS. On macOS,
// Node writes to pipes asynchronously, so exiting right after write() can cut
// off a large reply and Chrome then reports "Native host has exited".
function writeMessage(obj) {
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  return new Promise((resolve) => process.stdout.write(Buffer.concat([head, body]), resolve));
}

const SYSTEM_PROMPT = [
  "You are a translation engine embedded in a browser extension.",
  'The user message gives a target language and a JSON array of fragments taken from one web page, in page order. Each fragment is {"id": number, "text": string}.',
  "Translate the text of every fragment into the target language.",
  "Rules:",
  "- Return exactly one entry per input fragment, with the same id. Never merge, split or drop fragments, and never invent ids.",
  "- Fragments may be partial sentences because the page splits them around links or formatting; translate each so the pieces still read naturally when shown side by side.",
  "- Keep numbers, URLs, code, product names and placeholders such as {name} or %s unchanged.",
  "- If a fragment is already in the target language, or should not be translated, return its text unchanged.",
  '- Reply with JSON only: {"translations": [{"id": 0, "text": "..."}, ...]}.',
].join("\n");

const SCHEMA = JSON.stringify({
  type: "object",
  properties: {
    translations: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "integer" }, text: { type: "string" } },
        required: ["id", "text"],
        additionalProperties: false,
      },
    },
  },
  required: ["translations"],
  additionalProperties: false,
});

// One `claude -p` run. Returns a Map from id to translated text.
function callClaude(items, { targetLang, model, effort }) {
  const args = [
    "-p",
    "--output-format", "json",
    "--json-schema", SCHEMA,
    "--system-prompt", SYSTEM_PROMPT,
    "--tools", "",
    "--strict-mcp-config",
    "--setting-sources", "",
    "--no-session-persistence",
  ];
  if (model && model !== "default") args.push("--model", model);
  if (effort) args.push("--effort", effort);

  const prompt =
    `Target language: ${targetLang}\n` +
    `Number of fragments: ${items.length}\n` +
    `Fragments (JSON):\n${JSON.stringify(items)}`;

  // Run in an empty folder so no project CLAUDE.md is picked up.
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "ctc-"));

  return new Promise((resolve, reject) => {
    const child = spawn(CLAUDE_BIN, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("Claude Code の応答が 180 秒以内に返りませんでした。"));
    }, TIMEOUT_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(
        e.code === "ENOENT"
          ? `claude コマンドが見つかりません (${CLAUDE_BIN})。install.sh をもう一度実行してください。`
          : String(e.message || e)
      ));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      fs.rm(cwd, { recursive: true, force: true }, () => {});
      let res;
      try {
        res = JSON.parse(out);
      } catch {
        log("unparseable output", code, out.slice(0, 500), err.slice(0, 500));
        return reject(new Error(`Claude Code が失敗しました (終了コード ${code}): ${(err || out).trim().slice(0, 300)}`));
      }
      if (res.is_error) {
        return reject(new Error(`Claude Code エラー: ${String(res.result || res.subtype).slice(0, 300)}`));
      }
      let data = res.structured_output;
      if (!data && typeof res.result === "string") {
        const m = res.result.match(/\{[\s\S]*\}/);
        try { data = m && JSON.parse(m[0]); } catch {}
      }
      const tr = data && data.translations;
      if (!Array.isArray(tr)) return reject(new Error("Claude Code の返答から翻訳を読み取れませんでした。"));

      const wanted = new Set(items.map((it) => it.id));
      const byId = new Map();
      tr.forEach((t, i) => {
        // Expected shape: {id, text}. A plain string list of the same length
        // is accepted by position as a fallback.
        if (t && typeof t === "object" && wanted.has(Number(t.id)) && typeof t.text === "string") {
          if (!byId.has(Number(t.id))) byId.set(Number(t.id), t.text);
        } else if (typeof t === "string" && tr.length === items.length) {
          byId.set(items[i].id, t);
        }
      });
      const extra = tr.length - byId.size;
      if (extra > 0 || byId.size < items.length) {
        log(`mismatch: sent ${items.length}, got ${tr.length}, matched ${byId.size}`);
      }
      resolve(byId);
    });
    child.stdin.end(prompt);
  });
}

// Translates by id, then retries once with only the fragments that came back
// missing. Anything still missing is returned as null (left untranslated).
async function translate({ texts, targetLang, model, effort }) {
  const opts = { targetLang, model, effort };
  const items = texts.map((text, id) => ({ id, text }));
  const result = new Map(await callClaude(items, opts));

  const missing = items.filter((it) => !result.has(it.id));
  if (missing.length) {
    try {
      const retry = await callClaude(missing, opts);
      for (const [id, text] of retry) result.set(id, text);
    } catch (e) {
      log("retry failed", e.message);
    }
  }
  const translations = items.map((it) => (result.has(it.id) ? result.get(it.id) : null));
  return { translations, missing: translations.filter((t) => t === null).length };
}

(async () => {
  let msg;
  try {
    msg = await readMessage();
  } catch (e) {
    log("read error", e.message);
    process.exit(1);
  }
  try {
    if (msg.type === "ping") {
      await writeMessage({ ok: true, pong: true, claude: CLAUDE_BIN });
    } else if (msg.type === "translate") {
      const { translations, missing } = await translate(msg);
      await writeMessage({ ok: true, translations, missing });
    } else {
      await writeMessage({ ok: false, error: `unknown message type: ${msg.type}` });
    }
  } catch (e) {
    log("error", e.message);
    await writeMessage({ ok: false, error: String(e.message || e) });
  }
  process.exit(0);
})();
