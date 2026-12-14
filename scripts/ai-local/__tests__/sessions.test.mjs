import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { connectCodex, inspectCodex, resumeInteractive } from "../session-codex.mjs";
import { discoverRepository, parseIssueName, readBindings, registerSession } from "../session-registry.mjs";
import { parseSessionArguments, runSessionCommand, sessionsMain } from "../sessions-cli.mjs";
import { runCodexPlanning } from "../codex.mjs";
import { ensureRuntimeLayout } from "../runtime.mjs";

const A = "019abcde-0000-7000-8000-000000000001";
const B = "019abcde-0000-7000-8000-000000000002";
const C = "019abcde-0000-7000-8000-000000000003";
const issueName = "gh-33-production-readiness-review";

function git(cwd, ...args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

async function fixture(t) {
  const temp = await realpath(await mkdtemp(path.join(os.tmpdir(), "issue sessions-")));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, "main checkout");
  const worktree = path.join(temp, "issue-33-review-project");
  await mkdir(root);
  git(root, "init", "-q", "--initial-branch=main");
  git(root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-q", "--allow-empty", "-m", "fixture");
  git(root, "worktree", "add", "-q", "-b", "feature/33-review-project", worktree);
  const changePath = path.join(root, "openspec", "changes", issueName);
  await mkdir(changePath, { recursive: true });
  await writeFile(path.join(changePath, "proposal.md"), "Existing authoritative plan\n");
  const repository = await discoverRepository(root);
  const environment = { ...process.env, CODEX_HOME: path.join(temp, "codex") };
  const binding = { issueName, worktreePath: worktree, planningRoot: root, changeId: issueName, sessionId: A };
  return { temp, root, worktree, repository, environment, binding, changePath };
}

function commandDependencies(f, answers = [], threads = []) {
  const calls = [];
  let text = "";
  const api = {
    async read(id) { calls.push(["read", id]); return { id, cwd: f.worktree }; },
    async list(cwd) { calls.push(["list", cwd]); return threads; },
    async start(cwd, options) { calls.push(["start", cwd, options]); return { id: C, cwd }; },
    async close() { calls.push(["close"]); },
  };
  return {
    cwd: f.root, environment: f.environment, api, calls,
    output: { write: (chunk) => { text += chunk; } },
    errorOutput: { write: (chunk) => { text += chunk; } },
    prompt: { ask: async (question) => { calls.push(["ask", question]); assert.ok(answers.length, `Unexpected question: ${question}`); return answers.shift(); } },
    inspectCodex: async () => "codex-cli fixture",
    connectCodex: async () => api,
    resumeInteractive: async (options) => { calls.push(["resume", options]); return { exitCode: 0 }; },
    text: () => text,
  };
}

test("single generic command parses supported short/full/new/register forms and rejects unsafe input", () => {
  assert.equal(parseSessionArguments(["list"]).mode, "list");
  assert.equal(parseSessionArguments([issueName]).issueNumber, 33);
  assert.equal(parseSessionArguments(["gh-33", "--new"]).newSession, true);
  assert.equal(parseSessionArguments(["register", issueName, "--worktree", "/tmp/w", "--change", issueName]).mode, "register");
  for (const args of [["gh-33", "--last"], ["list", "--new"], ["gh-33", "--new", "--new"], ["register", "gh-33"], ["../gh-33"], ["gh-0"], ["gh-33;echo"]]) assert.throws(() => parseSessionArguments(args));
  assert.throws(() => parseIssueName("gh-9007199254740992"));
});

test("registry is shared across real linked worktrees, private, atomic and not tracked", async (t) => {
  const f = await fixture(t);
  await Promise.all([A, B].map((sessionId) => registerSession(f.repository, { ...f.binding, sessionId }, { environment: f.environment })));
  const other = await discoverRepository(f.worktree);
  assert.equal(other.registry, f.repository.registry);
  assert.deepEqual((await readBindings(other)).map((x) => x.sessionId).sort(), [A, B]);
  assert.equal((await stat(other.registry)).mode & 0o777, 0o700);
  assert.equal(git(f.root, "status", "--short").includes("ai-sessions"), false);
  assert.equal(git(f.root, "status", "--short").includes("openspec"), true);
  assert.equal((await readFile(path.join(f.changePath, "proposal.md"), "utf8")), "Existing authoritative plan\n");
});

test("registration rejects foreign repositories, branch conflicts, invalid UUIDs and corrupt registry", async (t) => {
  const f = await fixture(t);
  await assert.rejects(registerSession(f.repository, { ...f.binding, branch: "wrong" }), { code: "worktree_identity_conflict" });
  await assert.rejects(registerSession(f.repository, { ...f.binding, sessionId: "last" }), { code: "session_registration_invalid" });
  const foreign = path.join(f.temp, "foreign");
  await mkdir(foreign);
  git(foreign, "init", "-q");
  await assert.rejects(registerSession(f.repository, { ...f.binding, worktreePath: foreign }), { code: "worktree_identity_conflict" });
  await mkdir(f.repository.registry, { recursive: true });
  await writeFile(path.join(f.repository.registry, "corrupt.json"), "{bad");
  await assert.rejects(registerSession(f.repository, f.binding), { code: "session_registry_invalid" });
});

test("short and full aliases resume the recorded explicit UUID from either worktree", async (t) => {
  const f = await fixture(t);
  await registerSession(f.repository, f.binding, { environment: f.environment });
  for (const [name, cwd] of [["gh-33", f.worktree], [issueName, f.root]]) {
    const d = commandDependencies(f);
    d.cwd = cwd;
    assert.equal((await runSessionCommand([name], d)).exitCode, 0);
    const options = d.calls.find(([kind]) => kind === "resume")[1];
    assert.equal(options.sessionId, A);
    assert.equal(options.cwd, f.worktree);
    assert.equal(options.prompt, undefined);
    assert.ok(d.calls.findIndex(([kind]) => kind === "close") < d.calls.findIndex(([kind]) => kind === "resume"));
  }
});

test("missing session requires confirmation; cancellation creates no session or mapping", async (t) => {
  const f = await fixture(t);
  const d = commandDependencies(f, ["n"]);
  assert.equal((await runSessionCommand(["gh-33"], d)).kind, "cancelled");
  assert.equal(d.calls.some(([kind]) => ["start", "resume"].includes(kind)), false);
  assert.equal((await readBindings(f.repository)).length, 0);
});

test("new sessions register before handoff and explicit --new preserves older mappings", async (t) => {
  const f = await fixture(t);
  await registerSession(f.repository, f.binding, { environment: f.environment });
  const d = commandDependencies(f);
  d.resumeInteractive = async ({ sessionId, prompt }) => {
    assert.ok((await readBindings(f.repository)).some((x) => x.sessionId === sessionId));
    assert.equal(prompt, undefined);
    assert.match(d.calls.find(([kind]) => kind === "start")[2].context, /Do not start implementation/);
    return { exitCode: 7 };
  };
  assert.equal((await runSessionCommand(["gh-33", "--new"], d)).exitCode, 7);
  assert.deepEqual((await readBindings(f.repository)).map((x) => x.sessionId).sort(), [A, C]);
});

test("no-session accepted creation and ambiguous registered session selection are explicit", async (t) => {
  const f = await fixture(t);
  const fresh = commandDependencies(f, ["yes"]);
  await runSessionCommand([issueName], fresh);
  assert.ok(fresh.calls.some(([kind]) => kind === "start"));
  await registerSession(f.repository, { ...f.binding, sessionId: B }, { environment: f.environment });
  const d = commandDependencies(f, ["invalid", "2"]);
  await runSessionCommand(["gh-33"], d);
  const offered = (await readBindings(f.repository));
  assert.equal(d.calls.find(([kind]) => kind === "resume")[1].sessionId, offered[1].sessionId);
  assert.match(d.text(), /Registered Codex sessions/);
});

test("unregistered exact-cwd sessions require adoption, even with one candidate", async (t) => {
  const f = await fixture(t);
  const d = commandDependencies(f, ["yes"], [{ id: A, cwd: f.worktree, createdAt: 1 }]);
  await runSessionCommand([issueName], d);
  assert.match(d.calls.find(([kind]) => kind === "ask")[1], /Associate and resume/);
  assert.equal((await readBindings(f.repository))[0].sessionId, A);
  const f2 = await fixture(t);
  const cancelled = commandDependencies(f2, ["q"], [{ id: A, cwd: f2.worktree }, { id: B, cwd: f2.worktree }]);
  assert.equal((await runSessionCommand(["gh-33"], cancelled)).kind, "cancelled");
  assert.equal(cancelled.calls.some(([kind]) => kind === "resume"), false);
});

test("ambiguous real worktrees and changes require choices, never newest inference", async (t) => {
  const f = await fixture(t);
  const second = path.join(f.temp, "issue-33-alternative");
  git(f.root, "worktree", "add", "-q", "-b", "issue/33-alternative", second);
  await mkdir(path.join(f.root, "openspec", "changes", "gh-33-other"), { recursive: true });
  const d = commandDependencies(f, ["q"]);
  assert.equal((await runSessionCommand(["gh-33"], d)).kind, "cancelled");
  assert.match(d.text(), /Matching worktrees/);
  const full = commandDependencies(f, ["1", "n"]);
  await runSessionCommand([issueName], full);
  assert.doesNotMatch(full.text(), /Matching OpenSpec changes/);
});

test("missing worktree offers recovery and never launches; verified relocated checkout preserves UUID", async (t) => {
  const f = await fixture(t);
  await registerSession(f.repository, f.binding, { environment: f.environment });
  const moved = path.join(f.temp, "moved checkout");
  git(f.root, "worktree", "move", f.worktree, moved);
  const d = commandDependencies(f, ["yes"]);
  await runSessionCommand(["gh-33"], d);
  assert.equal(d.calls.find(([kind]) => kind === "resume")[1].cwd, moved);
  assert.equal((await readBindings(f.repository))[0].sessionId, A);
  await rm(moved, { recursive: true });
  const missing = commandDependencies(f, ["yes"]);
  assert.equal((await runSessionCommand(["gh-33"], missing)).kind, "worktree_missing");
  assert.match(missing.text(), /git worktree repair/);
  assert.equal(missing.calls.some(([kind]) => kind === "resume"), false);
});

test("active registration uses CODEX_THREAD_ID, rejects unrelated cwd and list is noninteractive", async (t) => {
  const f = await fixture(t);
  const d = commandDependencies(f);
  d.environment = { ...f.environment, CODEX_THREAD_ID: A };
  const argv = ["register", issueName, "--worktree", f.worktree, "--planning-root", f.root, "--change", issueName];
  assert.equal((await runSessionCommand(argv, d)).record.sessionId, A);
  d.api.read = async (id) => ({ id, cwd: "/unrelated" });
  await assert.rejects(runSessionCommand(argv, d), { code: "session_identity_conflict" });
  const listing = commandDependencies(f);
  delete listing.prompt;
  assert.equal((await runSessionCommand(["list"], listing)).bindings.length, 1);
  assert.equal(listing.calls.length, 0);
  const noninteractive = { ...listing, input: { isTTY: false } };
  assert.equal((await sessionsMain(["gh-33"], noninteractive)).code, "terminal_required");
});

test("metadata API and home mismatches stop without replacement-session fallback", async (t) => {
  const f = await fixture(t);
  await registerSession(f.repository, f.binding, { environment: f.environment });
  const d = commandDependencies(f);
  d.api.read = async () => { throw Object.assign(new Error("metadata unavailable"), { code: "codex_metadata_failed" }); };
  await assert.rejects(runSessionCommand(["gh-33"], d), { code: "codex_metadata_failed" });
  assert.equal(d.calls.some(([kind]) => ["start", "resume"].includes(kind)), false);
  d.environment = { ...f.environment, CODEX_HOME: "/other" };
  await assert.rejects(runSessionCommand(["gh-33"], d), { code: "codex_home_mismatch" });
});

test("interactive handoff inherits terminal, uses argv/cwd and propagates exit/signals", async () => {
  const target = new EventEmitter();
  let observed;
  const child = new EventEmitter();
  const result = resumeInteractive({ sessionId: A, cwd: "/tmp/path with spaces", signalTarget: target,
    spawnProcess(command, args, options) { observed = { command, args, options }; return child; } });
  assert.equal(observed.options.stdio, "inherit");
  assert.equal(observed.options.shell, false);
  assert.deepEqual(observed.args, ["resume", A, "--cd", "/tmp/path with spaces"]);
  assert.equal(observed.options.cwd, "/tmp/path with spaces");
  child.emit("exit", null, "SIGINT");
  assert.equal((await result).exitCode, 130);
  assert.equal(target.listenerCount("SIGINT"), 0);
});

test("Codex planning registers streamed UUID once even when subsequent planning fails", async (t) => {
  const f = await fixture(t);
  const runtimePaths = await ensureRuntimeLayout(path.join(f.temp, "runtime"));
  const captured = [];
  const line = `${JSON.stringify({ type: "thread.started", thread_id: A })}\n`;
  await assert.rejects(runCodexPlanning({ repositoryRoot: f.root, runtimePaths, prompt: "fixture",
    async onSessionStarted(sessionId) { captured.push(sessionId); await registerSession(f.repository, { ...f.binding, sessionId }, { environment: f.environment }); },
    async runCommand(_cmd, args, options) {
      options.onStdout(line.slice(0, 10));
      options.onStdout(line.slice(10));
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.deepEqual(captured, [A]);
      await writeFile(args[args.indexOf("--output-last-message") + 1], "");
      return { stdout: line, stderr: "planning failed", exitCode: 1 };
    },
  }), { code: "codex_failed" });
  assert.deepEqual(captured, [A]);
  assert.equal((await readBindings(f.repository))[0].sessionId, A);
});

test("native JSON-RPC adapter paginates metadata and validates UUIDs without model turns", async (t) => {
  const f = await fixture(t);
  const executable = path.join(f.temp, "fake-codex.cjs");
  await writeFile(executable, `const {createInterface}=require('node:readline');
const rl=createInterface({input:process.stdin});
rl.on('line',line=>{const q=JSON.parse(line); if(!q.id)return;
let result={};
if(q.method==='thread/list')result=q.params.includedThreadIds?{data:[{id:q.params.includedThreadIds[0],cwd:${JSON.stringify(f.worktree)}}]}:{data:[{id:q.params.cursor?'${B}':'${A}',cwd:q.params.cwd}],nextCursor:q.params.cursor?null:'page-2'};
if(q.method==='thread/read')result={thread:{id:q.params.threadId,cwd:${JSON.stringify(f.worktree)}}};
if(q.method==='thread/start')result={thread:{id:'${C}',cwd:q.params.cwd,ephemeral:false}};
if(q.method.startsWith('turn/'))throw Error('A model turn is forbidden');
process.stdout.write(JSON.stringify({id:q.id,result})+'\\n');});`);
  const api = await connectCodex({ cwd: f.root, spawnProcess: (_cmd, _args, options) => spawn(process.execPath, [executable], options) });
  try {
    assert.deepEqual((await api.list(f.worktree)).map((x) => x.id), [A, B]);
    assert.equal((await api.read(A)).id, A);
    assert.equal((await api.start(f.worktree)).id, C);
    await assert.rejects(api.read("--last"), { code: "invalid_session_id" });
  } finally { await api.close(); }
});

test("Codex support detection rejects unsupported flags instead of guessing", async () => {
  await assert.rejects(inspectCodex({ runCommand: async () => ({ exitCode: 0, stdout: "old CLI" }) }), { code: "codex_unsupported" });
});
