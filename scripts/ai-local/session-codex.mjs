import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

import { redact, runProcess } from "./process.mjs";
import { sessionError, UUID } from "./session-registry.mjs";

export async function inspectCodex({ cwd, environment = process.env, runCommand = runProcess } = {}) {
  const options = { cwd, env: environment, timeoutMs: 10_000 };
  const version = await runCommand("codex", ["--version"], options);
  const help = await runCommand("codex", ["resume", "--help"], options);
  if (version.exitCode !== 0 || help.exitCode !== 0 || version.timedOut || help.timedOut ||
      !help.stdout.includes("SESSION_ID") || !help.stdout.includes("--cd")) {
    throw sessionError("codex_unsupported", "Installed Codex must support explicit resume SESSION_ID and --cd. Inspect codex resume --help.");
  }
  return version.stdout.trim();
}

// Native metadata only: no rollout parsing, prompt scraping or model turns.
export async function connectCodex({ cwd, environment = process.env, spawnProcess = spawn, timeoutMs = 15_000 } = {}) {
  const child = spawnProcess("codex", ["app-server", "--stdio"], {
    cwd, env: environment, shell: false, stdio: ["pipe", "pipe", "pipe"],
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map();
  let nextId = 0;
  let stopped = false;
  let diagnostic = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { diagnostic = (diagnostic + redact(chunk)).slice(-2048); });
  const fail = (message) => {
    stopped = true;
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(sessionError("codex_metadata_failed", message));
    }
    pending.clear();
  };
  child.on("error", () => fail("Could not start codex app-server. Install a compatible Codex CLI."));
  child.on("exit", () => fail(`Codex metadata server exited. ${diagnostic}`));
  child.stdin.on("error", () => fail("Codex metadata connection closed."));
  lines.on("line", (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const request = pending.get(message.id);
    if (request && !message.method) {
      pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.error) request.reject(sessionError("codex_metadata_failed", `Codex ${request.method}: ${redact(message.error.message).slice(0, 500)}`));
      else request.resolve(message.result);
    } else if (message.method && message.id !== undefined) {
      child.stdin.write(`${JSON.stringify({ id: message.id, error: { code: -32601, message: "Metadata client cannot approve actions." } })}\n`);
    }
  });
  const request = (method, params) => new Promise((resolve, reject) => {
    if (stopped) return reject(sessionError("codex_metadata_failed", "Codex metadata connection is closed."));
    const id = ++nextId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(sessionError("codex_metadata_timeout", `Codex ${method} timed out; no fallback conversation was selected.`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer, method });
    child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  });
  const close = async () => {
    lines.close();
    fail("Codex metadata client closed.");
    if (child.exitCode !== null || child.signalCode) return;
    child.stdin.end();
    await new Promise((resolve) => {
      const timer = setTimeout(() => { child.kill("SIGTERM"); resolve(); }, 1500);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
    });
  };
  try {
    await request("initialize", { clientInfo: { name: "issue_session_launcher", title: "Issue sessions", version: "1.0.0" } });
    child.stdin.write(`${JSON.stringify({ method: "initialized", params: {} })}\n`);
  } catch (error) { await close(); throw error; }
  return {
    close,
    async read(id) {
      if (!UUID.test(id)) throw sessionError("invalid_session_id", "Codex session ID must be a UUID.");
      try {
        const result = await request("thread/read", { threadId: id, includeTurns: false });
        if (result?.thread?.id !== id) throw sessionError("session_identity_conflict", "Codex returned a different thread UUID.");
        return result.thread;
      } catch (error) {
        if (error.code !== "codex_metadata_failed" || !/(?:thread not loaded:|no rollout found|thread not found|no thread found)/i.test(error.message)) throw error;
      }
      throw sessionError("codex_session_missing", `No stored Codex conversation exists for ${id}.`);
    },
    async list(cwd, { archived = false } = {}) {
      const threads = [];
      const seen = new Set();
      let cursor = null;
      do {
        const page = await request("thread/list", { cwd, archived, cursor, limit: 100, modelProviders: [], sourceKinds: ["cli", "vscode", "exec", "appServer", "unknown"], sortKey: "created_at" });
        if (!Array.isArray(page?.data)) throw sessionError("codex_metadata_failed", "Codex returned invalid thread metadata.");
        threads.push(...page.data.filter((thread) => UUID.test(thread.id) && thread.cwd === cwd && !thread.parentThreadId));
        cursor = page.nextCursor;
        if (cursor && seen.has(cursor)) throw sessionError("codex_metadata_failed", "Codex pagination cursor repeated.");
        seen.add(cursor);
      } while (cursor);
      return threads;
    },
    async start(cwd, { context = "Issue workflow initialized. Wait for the user's direction before doing any work.", name = "Issue workflow" } = {}) {
      const result = await request("thread/start", { cwd, ephemeral: false });
      if (!UUID.test(result?.thread?.id ?? "") || result.thread.cwd !== cwd || result.thread.ephemeral === true) {
        throw sessionError("session_identity_conflict", "Codex did not return a persistent thread in the requested worktree.");
      }
      // Codex lazily persists empty threads. Seed only this new thread's context
      // through the native history method; this does not start a model turn.
      await request("thread/inject_items", { threadId: result.thread.id, items: [{ type: "message", role: "user", content: [{ type: "input_text", text: context }] }] });
      await request("thread/name/set", { threadId: result.thread.id, name });
      await request("thread/unsubscribe", { threadId: result.thread.id });
      const stored = await request("thread/read", { threadId: result.thread.id, includeTurns: false });
      if (stored?.thread?.id !== result.thread.id) throw sessionError("session_identity_conflict", "The new Codex conversation was not persisted under its original UUID.");
      return result.thread;
    },
  };
}

export function resumeInteractive({ sessionId, cwd, prompt, environment = process.env, spawnProcess = spawn, signalTarget = process }) {
  if (!UUID.test(sessionId)) throw sessionError("invalid_session_id", "Refusing to resume without an explicit UUID.");
  const args = ["resume", sessionId, "--cd", cwd];
  if (prompt) args.push(prompt);
  const env = { ...environment };
  delete env.CODEX_THREAD_ID;
  delete env.CODEX_SESSION_ID;
  return new Promise((resolve, reject) => {
    const child = spawnProcess("codex", args, { cwd, env, shell: false, stdio: "inherit" });
    // Ctrl-C reaches the foreground process group directly. Do not send it twice.
    const handlers = { SIGINT: () => {}, SIGTERM: () => child.kill("SIGTERM"), SIGHUP: () => child.kill("SIGHUP") };
    for (const [signal, handler] of Object.entries(handlers)) signalTarget.on(signal, handler);
    const cleanup = () => {
      for (const [signal, handler] of Object.entries(handlers)) signalTarget.removeListener(signal, handler);
    };
    child.once("error", () => { cleanup(); reject(sessionError("codex_launch_failed", "Could not launch interactive Codex; the saved mapping was retained.")); });
    child.once("exit", (code, signal) => { cleanup(); resolve({ exitCode: code ?? ({ SIGINT: 130, SIGTERM: 143, SIGHUP: 129 }[signal] ?? 1) }); });
  });
}
