import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, readlink, realpath, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { installGlobal, parseInstallArguments, RUNTIME_FILES } from "../install-global.mjs";

const projectRoot = fileURLToPath(new URL("../../../", import.meta.url));
const UUID = "019abcde-0000-7000-8000-000000000001";
const issueName = "gh-33-production-readiness-review";

async function fixture(t) {
  const temp = await realpath(await mkdtemp(path.join(os.tmpdir(), "global codex issue-")));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const prefix = path.join(temp, "local tools");
  const sourceRoot = path.join(temp, "source copy");
  for (const name of RUNTIME_FILES) {
    const destination = path.join(sourceRoot, name);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, await readFile(path.join(projectRoot, name)));
  }
  return { temp, prefix, sourceRoot };
}

function command(executable, args, options = {}) {
  const result = spawnSync(executable, args, { encoding: "utf8", ...options });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function initRepository(root) {
  command("git", ["init", "-q", "--initial-branch=main", root]);
  command("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-q", "-m", "fixture"]);
}

test("global installer parses explicit options and rejects incomplete/unsafe options", () => {
  assert.deepEqual(parseInstallArguments(["--prefix", "/tmp/tools", "--profile", "/tmp/zshrc", "--dry-run"]), { prefix: "/tmp/tools", profiles: ["/tmp/zshrc"], dryRun: true });
  for (const args of [["--prefix"], ["--force"], ["--prefix", "/tmp/a", "--prefix", "/tmp/b"], ["--skill", "--dry-run"]]) assert.throws(() => parseInstallArguments(args));
});

test("standalone install is idempotent and independent of the source checkout", async (t) => {
  const f = await fixture(t);
  const preview = await installGlobal({ ...f, dryRun: true });
  await assert.rejects(stat(f.prefix), { code: "ENOENT" });
  const first = await installGlobal(f);
  assert.equal(first.version, preview.version);
  const state = await stat(first.entry);
  const second = await installGlobal(f);
  assert.equal(second.linkChanged, false);
  assert.equal(second.releaseExists, true);
  assert.equal((await stat(second.entry)).mtimeMs, state.mtimeMs);
  assert.equal(await readlink(first.executable), first.entry);
  await rename(f.sourceRoot, `${f.sourceRoot}-unavailable`);
  const help = command(first.executable, ["--help"], { cwd: f.temp });
  assert.match(help, /ai-issue gh-33/);
  const repo = path.join(f.temp, "plain Git repo");
  initRepository(repo);
  assert.match(command(first.executable, ["list"], { cwd: repo }), /No registered sessions/);
  assert.deepEqual(await readdir(repo), [".git"]);
});

test("updating a release retains previous runtime and rejects modified installed files", async (t) => {
  const f = await fixture(t);
  const first = await installGlobal(f);
  await writeFile(path.join(f.sourceRoot, "scripts", "ai.mjs"), "\n// version fixture\n", { flag: "a" });
  const next = await installGlobal(f);
  assert.notEqual(next.version, first.version);
  assert.equal(await readFile(first.entry, "utf8"), await readFile(path.join(projectRoot, "scripts", "ai.mjs"), "utf8"));
  assert.match(command(next.executable, ["--help"], { cwd: f.temp }), /ai-issue/);
  await writeFile(next.entry, "changed by user");
  await assert.rejects(installGlobal(f), /incomplete or changed/);
});

test("managed skill and shell additions preserve surrounding content, modes and shell quoting", async (t) => {
  const f = await fixture(t);
  // Quotes and command-substitution syntax must stay literal paths.
  f.prefix = path.join(f.temp, "tools ' $(touch injected)");
  const profile = path.join(f.temp, ".zshrc"), skill = path.join(f.temp, "SKILL.md");
  await writeFile(profile, "# Existing shell config\nexport USER_SETTING=preserved\n", { mode: 0o640 });
  await writeFile(skill, "---\nname: ai-worktree\n---\n# Existing planning instructions\n");
  const options = { ...f, profiles: [profile], skill };
  await installGlobal(options);
  const once = await readFile(profile, "utf8"), skillOnce = await readFile(skill, "utf8");
  await installGlobal(options);
  assert.equal(await readFile(profile, "utf8"), once);
  assert.equal(await readFile(skill, "utf8"), skillOnce);
  assert.ok(once.startsWith("# Existing shell config\nexport USER_SETTING=preserved\n"));
  assert.equal((await stat(profile)).mode & 0o777, 0o640);
  assert.match(skillOnce, /actual active `CODEX_THREAD_ID`/);
  assert.match(skillOnce, /repository's explicit registration instructions/);
  const result = command("/bin/sh", ["-c", '. "$1"; ai-issue --help', "fixture", profile], { cwd: f.temp });
  assert.match(result, /ai-issue gh-33/);
  await assert.rejects(stat(path.join(f.temp, "injected")), { code: "ENOENT" });
});

test("conflicting executables, symlinks and malformed managed blocks stop before installation", async (t) => {
  const f = await fixture(t);
  const bin = path.join(f.prefix, "bin");
  await mkdir(bin, { recursive: true });
  const executable = path.join(bin, "ai-issue");
  await writeFile(executable, "unrelated executable");
  await assert.rejects(installGlobal(f), /unrelated executable/);
  assert.equal(await readFile(executable, "utf8"), "unrelated executable");
  await rm(executable);
  await symlink("/tmp/unrelated", executable);
  await assert.rejects(installGlobal(f), /unrelated executable link/);
  await rm(executable);
  const profile = path.join(f.temp, ".profile");
  await writeFile(profile, "# ai-issue:path:start\nmissing end marker\n");
  await assert.rejects(installGlobal({ ...f, profiles: [profile] }), /Malformed managed/);
  await assert.rejects(stat(path.join(f.prefix, "share")), { code: "ENOENT" });
  await rm(profile);
  await symlink(path.join(f.temp, "other-profile"), profile);
  await assert.rejects(installGlobal({ ...f, profiles: [profile] }), /regular file/);
});

test("renaming a legacy installation migrates blocks once and retains old runtime files", async (t) => {
  const f = await fixture(t);
  const oldEntry = path.join(f.prefix, "share", "codex-issue", "releases", "a".repeat(64), "scripts", "ai.mjs");
  const oldExecutable = path.join(f.prefix, "bin", "codex-issue");
  await mkdir(path.dirname(oldEntry), { recursive: true });
  await mkdir(path.dirname(oldExecutable), { recursive: true });
  await writeFile(oldEntry, "preserve the previous runtime\n");
  await symlink(oldEntry, oldExecutable);
  const profile = path.join(f.temp, ".zshrc"), skill = path.join(f.temp, "SKILL.md");
  await writeFile(profile, "# user setting\n# codex-issue:path:start\nexport OLD_SETTING=1\n# codex-issue:path:end\n# user tail\n");
  await writeFile(skill, "# user skill\n<!-- codex-issue:registration:start -->\ncodex-issue register\n<!-- codex-issue:registration:end -->\n# user skill tail\n");
  const options = { ...f, profiles: [profile], skill };
  const preview = await installGlobal({ ...options, dryRun: true });
  assert.equal(preview.legacyLink.file, oldExecutable);
  assert.equal(await readlink(oldExecutable), oldEntry);
  const installed = await installGlobal(options);
  await assert.rejects(stat(oldExecutable), { code: "ENOENT" });
  assert.equal(await readFile(oldEntry, "utf8"), "preserve the previous runtime\n");
  const shell = await readFile(profile, "utf8"), instructions = await readFile(skill, "utf8");
  assert.ok(shell.startsWith("# user setting\n") && shell.endsWith("# user tail\n"));
  assert.ok(instructions.startsWith("# user skill\n") && instructions.endsWith("# user skill tail\n"));
  assert.equal(shell.split("# ai-issue:path:start").length - 1, 1);
  assert.doesNotMatch(shell + instructions, /codex-issue/);
  assert.match(instructions, /ai-issue register/);
  assert.match(command(installed.executable, ["--help"], { cwd: f.temp }), /ai-issue gh-33/);
  const repeated = await installGlobal(options);
  assert.equal(repeated.legacyLink, null);
  assert.equal(await readFile(profile, "utf8"), shell);
  assert.equal(await readFile(skill, "utf8"), instructions);
});

test("rename leaves unrelated legacy executables and links intact", async (t) => {
  const f = await fixture(t);
  const legacy = path.join(f.prefix, "bin", "codex-issue");
  await mkdir(path.dirname(legacy), { recursive: true });
  await writeFile(legacy, "unrelated legacy executable");
  await installGlobal(f);
  assert.equal(await readFile(legacy, "utf8"), "unrelated legacy executable");
  await rm(legacy);
  await symlink("/tmp/another-program", legacy);
  await installGlobal(f);
  assert.equal(await readlink(legacy), "/tmp/another-program");
});

async function resumeWithTerminal(f, executable, repo, environment) {
  // PassThrough supplies the terminal markers needed by the launcher while the
  // fake native Codex adapter asserts that interactive fd streams are inherited.
  const worker = path.join(f.temp, "terminal-worker.mjs");
  await writeFile(worker, `Object.defineProperty(process.stdin, 'isTTY', {value:true}); Object.defineProperty(process.stdout, 'isTTY', {value:true}); process.argv=[process.execPath,${JSON.stringify(executable)},'gh-33']; await import(${JSON.stringify(pathToFileURL(executable).href)});`);
  return command(process.execPath, [worker], { cwd: repo, env: environment });
}

test("installed command registers and resumes isolated mappings in separate plain Git repositories", async (t) => {
  const f = await fixture(t);
  const installed = await installGlobal(f);
  const tools = path.join(f.temp, "fake tools");
  await mkdir(tools);
  const capture = path.join(f.temp, "resume-calls.jsonl");
  const fakeCodex = path.join(tools, "codex");
  await writeFile(fakeCodex, `#!${process.execPath}
const fs=require('node:fs');const args=process.argv.slice(2);
if(args[0]==='--version'){console.log('codex-cli fixture');process.exit(0)}
if(args[0]==='resume'&&args[1]==='--help'){console.log('resume SESSION_ID --cd DIR');process.exit(0)}
if(args[0]==='resume'){
 if(args.length!==4||args[1]!==${JSON.stringify(UUID)})throw Error('Unexpected resume arguments');
 if(!fs.fstatSync(0)||!fs.fstatSync(1)||!fs.fstatSync(2))throw Error('Missing inherited streams');
 fs.appendFileSync(process.env.CAPTURE,JSON.stringify({args,cwd:process.cwd()})+'\\n');process.exit(0)
}
if(args[0]!=='app-server')throw Error('New conversations are forbidden');
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const q=JSON.parse(line);if(!q.id)return;let result={};
 if(q.method==='thread/read')result={thread:{id:q.params.threadId,cwd:process.cwd(),createdAt:1,updatedAt:2}};
 else if(q.method!=='initialize')throw Error('Model turns or new threads are forbidden: '+q.method);
 console.log(JSON.stringify({id:q.id,result}));
});
`, { mode: 0o755 });
  const environment = { ...process.env, PATH: `${tools}${path.delimiter}${process.env.PATH}`, CODEX_HOME: path.join(f.temp, "codex-home"), CODEX_THREAD_ID: UUID, CAPTURE: capture };
  const repositories = [path.join(f.temp, "project A"), path.join(f.temp, "project B")];
  for (const [index, repo] of repositories.entries()) {
    initRepository(repo);
    const args = ["register", issueName, "--worktree", repo, "--planning-root", repo, "--change", issueName, "--title", `Repository ${index}`];
    assert.match(command(installed.executable, args, { cwd: repo, env: environment }), /Registered/);
  }
  await rename(f.sourceRoot, `${f.sourceRoot}-unavailable`);
  for (const [index, repo] of repositories.entries()) {
    const listing = command(installed.executable, ["list"], { cwd: repo, env: environment });
    assert.match(listing, new RegExp(`Repository ${index}`));
    assert.doesNotMatch(listing, new RegExp(`Repository ${1 - index}`));
    await resumeWithTerminal(f, installed.executable, repo, environment);
    assert.deepEqual(await readdir(repo), [".git"]);
  }
  const calls = (await readFile(capture, "utf8")).trim().split("\n").map(JSON.parse);
  assert.deepEqual(calls, repositories.map((repo) => ({ args: ["resume", UUID, "--cd", repo], cwd: repo })));
});
