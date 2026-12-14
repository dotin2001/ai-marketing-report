#!/usr/bin/env node

import { createHash, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, readFile, readlink, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const RUNTIME_FILES = [
  "scripts/ai.mjs",
  ...["sessions-cli", "session-codex", "session-registry", "selector", "preflight", "process", "runtime", "errors"].map((name) => `scripts/ai-local/${name}.mjs`),
];
const SOURCE_ROOT = path.resolve(import.meta.dirname, "../..");
const START = "<!-- ai-issue:registration:start -->";
const END = "<!-- ai-issue:registration:end -->";
const PROFILE_START = "# ai-issue:path:start";
const PROFILE_END = "# ai-issue:path:end";
const shellQuote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
const fail = (message) => { throw new Error(message); };

async function info(file) {
  try { return await lstat(file); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

function managedBlock(original, start, end, block) {
  const starts = original.split(start).length - 1, ends = original.split(end).length - 1;
  if (starts > 1 || ends > 1 || starts !== ends) fail(`Malformed managed configuration markers: ${start}`);
  if (!starts) return `${original}${original && !original.endsWith("\n") ? "\n" : ""}\n${block}\n`;
  const first = original.indexOf(start), last = original.indexOf(end);
  if (last < first) fail(`Reversed managed configuration markers: ${start}`);
  return `${original.slice(0, first)}${block}${original.slice(last + end.length)}`;
}

function renamedManagedBlock(original, start, end, block) {
  const oldStart = start.replace("ai-issue", "codex-issue");
  const oldEnd = end.replace("ai-issue", "codex-issue");
  if (original.includes(oldStart) || original.includes(oldEnd)) {
    if (original.includes(start) || original.includes(end)) fail(`Conflicting old and new managed configuration markers: ${start}`);
    return managedBlock(original, oldStart, oldEnd, block);
  }
  return managedBlock(original, start, end, block);
}

export function globalSkillBlock(executable) {
  return `${START}
## Global Codex conversation registration

Use the installed global \`ai-issue\` command in any Git repository; no project npm script is required. If it is absent from the active agent's PATH, use ${shellQuote(executable)} directly. Do not install project files just to register or resume a conversation.

- During issue resolution (step 2), run \`ai-issue list\` from the planning project root and reuse matching session, branch, checkout and change identities before creating anything.
- At step 6, follow the repository's explicit registration instructions when present. Otherwise run the following command with cwd set to the verified planning project root, passing each value as a separate argv argument:

\`\`\`text
ai-issue register <gh-issue-name> --worktree <absolute-code-checkout> --planning-root <absolute-planning-root> --change <change-id> --title <actual-issue-title>
\`\`\`

- The existing planning checkout is the default code checkout. Register once the identity is known, before further planning, and again if it changes. The command reads the actual active \`CODEX_THREAD_ID\`. Never invent a UUID, register a subagent/parent UUID or use \`--last\`. If unavailable, report the limitation and require an explicitly confirmed UUID with \`--session\`.
- Registries remain private in each repository's Git common directory, shared by its linked worktrees. Registration is not OpenSpec approval, implementation authorization or legacy Project synchronization evidence.
- To reopen a conversation, use \`ai-issue gh-<number>\` or the exact full change name. Resume without an initial prompt and wait for the user's next message; do not repeat issue analysis, recreate artifacts/checkouts or execute unfinished tasks. Use \`--new\` only when explicitly requested.
${END}`;
}

async function configEdit(file, transform, required = false) {
  const state = await info(file);
  if (required && !state) fail(`Required global skill does not exist: ${file}`);
  if (state && !state.isFile()) fail(`Configuration must be a regular file, not a symlink: ${file}`);
  const before = state ? await readFile(file, "utf8") : "";
  return { file, before, after: transform(before), mode: state ? state.mode & 0o777 : 0o600, existed: Boolean(state) };
}

async function plainDirectory(directory) {
  const state = await info(directory);
  if (state && !state.isDirectory()) fail(`Installation directory is not a plain directory: ${directory}`);
}

export async function planGlobalInstall({ prefix = path.join(os.homedir(), ".local"), profiles = [], skill, sourceRoot = SOURCE_ROOT } = {}) {
  if (Number(process.versions.node.split(".")[0]) < 22) fail("ai-issue requires Node.js 22 or newer.");
  prefix = path.resolve(prefix);
  const executable = path.join(prefix, "bin", "ai-issue");
  const releases = path.join(prefix, "share", "ai-issue", "releases");
  // Reject symlinks in installer-owned directories, without following them to
  // overwrite unrelated applications or configuration.
  for (const directory of [prefix, path.dirname(executable), path.join(prefix, "share"), path.dirname(releases), releases]) await plainDirectory(directory);
  const files = await Promise.all(RUNTIME_FILES.map(async (name) => ({ name, content: await readFile(path.join(sourceRoot, name)) })));
  const hash = createHash("sha256");
  for (const { name, content } of files) hash.update(name).update("\0").update(content).update("\0");
  const version = hash.digest("hex");
  const release = path.join(releases, version);
  const entry = path.join(release, "scripts", "ai.mjs");
  const legacyExecutable = path.join(prefix, "bin", "codex-issue");
  const legacyState = await info(legacyExecutable);
  let legacyLink = null;
  if (legacyState?.isSymbolicLink()) {
    const target = await readlink(legacyExecutable);
    const oldReleases = path.join(prefix, "share", "codex-issue", "releases");
    const relative = path.relative(oldReleases, path.resolve(path.dirname(legacyExecutable), target)).split(path.sep).join("/");
    if (/^[a-f0-9]{64}\/scripts\/ai\.mjs$/.test(relative)) legacyLink = { file: legacyExecutable, target };
  }
  const destination = await info(executable);
  if (destination) {
    if (!destination.isSymbolicLink()) fail(`Refusing to replace an unrelated executable: ${executable}`);
    const previous = path.resolve(path.dirname(executable), await readlink(executable));
    const relative = path.relative(releases, previous);
    if (!/^[a-f0-9]{64}\/scripts\/ai\.mjs$/.test(relative.split(path.sep).join("/"))) fail(`Refusing to replace an unrelated executable link: ${executable}`);
  }
  const releaseState = await info(release);
  if (releaseState) {
    if (!releaseState.isDirectory()) fail(`Installed release is not a plain directory: ${release}`);
    for (const { name, content } of files) {
      await plainDirectory(path.join(release, path.dirname(name)));
      const target = path.join(release, name), state = await info(target);
      if (!state?.isFile() || !(await readFile(target)).equals(content)) fail(`Installed release is incomplete or changed: ${target}`);
    }
  }
  const bin = path.dirname(executable);
  const profileBlock = `${PROFILE_START}\ncase ":$PATH:" in\n  *${shellQuote(`:${bin}:`)}*) ;;\n  *) export PATH=${shellQuote(bin)}:"$PATH" ;;\nesac\n${PROFILE_END}`;
  const edits = [];
  if (skill && profiles.some((file) => path.resolve(file) === path.resolve(skill))) fail("Skill and shell profile must be separate files.");
  for (const file of new Set(profiles.map((file) => path.resolve(file)))) edits.push(await configEdit(file, (text) => renamedManagedBlock(text, PROFILE_START, PROFILE_END, profileBlock)));
  if (skill) edits.push(await configEdit(path.resolve(skill), (text) => renamedManagedBlock(text, START, END, globalSkillBlock(executable)), true));
  return { prefix, executable, release, entry, files, edits, version, legacyLink, releaseExists: Boolean(releaseState), linkChanged: !destination || path.resolve(path.dirname(executable), await readlink(executable)) !== entry };
}

async function publishConfig(edit) {
  // Do not overwrite user edits made since preview/preflight.
  const state = await info(edit.file);
  if (Boolean(state) !== edit.existed || (state && (!state.isFile() || await readFile(edit.file, "utf8") !== edit.before))) fail(`Configuration changed during installation: ${edit.file}`);
  if (edit.before === edit.after) return;
  await mkdir(path.dirname(edit.file), { recursive: true });
  const temporary = `${edit.file}.ai-issue-${randomUUID()}.partial`;
  try {
    await writeFile(temporary, edit.after, { flag: "wx", mode: edit.mode });
    await chmod(temporary, edit.mode);
    await rename(temporary, edit.file);
  } finally { await rm(temporary, { force: true }); }
}

export async function installGlobal(options = {}) {
  const plan = await planGlobalInstall(options);
  if (options.dryRun) return plan;
  await mkdir(path.dirname(plan.release), { recursive: true, mode: 0o700 });
  if (!plan.releaseExists) {
    const staging = `${plan.release}.${randomUUID()}.partial`;
    try {
      for (const { name, content } of plan.files) {
        const destination = path.join(staging, name);
        await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
        await writeFile(destination, content, { flag: "wx", mode: name === "scripts/ai.mjs" ? 0o755 : 0o600 });
      }
      try { await rename(staging, plan.release); } catch (error) {
        // A concurrent identical installer can publish this same release first.
        if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
        await planGlobalInstall(options);
      }
    } finally { await rm(staging, { recursive: true, force: true }); }
  }
  await chmod(plan.entry, 0o755);
  if (plan.linkChanged) {
    // Recheck ownership before atomic link replacement.
    await planGlobalInstall(options);
    await mkdir(path.dirname(plan.executable), { recursive: true });
    const temporary = `${plan.executable}.${randomUUID()}.partial`;
    try {
      await symlink(plan.entry, temporary);
      await rename(temporary, plan.executable);
    } finally { await rm(temporary, { force: true }); }
  }
  for (const edit of plan.edits) await publishConfig(edit);
  if (plan.legacyLink) {
    const state = await info(plan.legacyLink.file);
    if (!state?.isSymbolicLink() || await readlink(plan.legacyLink.file) !== plan.legacyLink.target) fail(`Legacy executable changed during installation: ${plan.legacyLink.file}`);
    await unlink(plan.legacyLink.file);
  }
  return plan;
}

export function parseInstallArguments(argv) {
  const options = { profiles: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--dry-run") { options.dryRun = true; continue; }
    if (["--help", "-h"].includes(flag) && argv.length === 1) return { help: true };
    if (!["--prefix", "--profile", "--skill"].includes(flag) || !argv[index + 1] || argv[index + 1].startsWith("--")) fail(`Unsupported or incomplete installer argument: ${flag}`);
    const value = argv[++index];
    if (flag === "--profile") options.profiles.push(value);
    else {
      const key = flag.slice(2);
      if (options[key]) fail(`Duplicate installer argument: ${flag}`);
      options[key] = value;
    }
  }
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const options = parseInstallArguments(process.argv.slice(2));
    if (options.help) process.stdout.write("Usage: node scripts/ai-local/install-global.mjs [--prefix ~/.local] [--profile <shell-file>]... [--skill <ai-worktree/SKILL.md>] [--dry-run]\n");
    else {
      const result = await installGlobal(options);
      process.stdout.write(`${options.dryRun ? "Preview" : "Installed"}: ${result.executable}\nRelease: ${result.version}\n`);
      for (const edit of result.edits) process.stdout.write(`${edit.before === edit.after ? "Unchanged" : options.dryRun ? "Would update" : "Updated"}: ${edit.file}\n`);
      if (result.legacyLink) process.stdout.write(`${options.dryRun ? "Would remove owned legacy link" : "Removed owned legacy link"}: ${result.legacyLink.file}\n`);
    }
  } catch (error) { process.stderr.write(`[global_install_failed] ${error.message}\n`); process.exitCode = 1; }
}
