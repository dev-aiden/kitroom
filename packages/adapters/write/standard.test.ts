import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { PathContext } from "../types";
import { buildBundle, bundleCandidates, type KitroomBundle } from "./bundle";
import { choiceKey, commitBundleImport, parseBundle, planBundleImport } from "./bundle-import";
import { readManagedMcp, saveMcpServer } from "./config-store";
import { saveManagedPermissions } from "./permissions";
import {
  clearStandard,
  planStandardPush,
  proposeStandard,
  pushStandard,
  readStandard,
  saveStandard,
  standardChoices,
  standardOrigins,
  standardReport,
  standardSecretValues,
} from "./standard";
import { fetchGitBundle, gitRunner } from "./standard-git";
import { deleteSkill, listAgents, listSkills, saveAgent, saveSkill } from "./store";

let root: string, team: PathContext, me: PathContext;
// Built at run time so the repository holds nothing that looks like a token.
const secret = ["my", "own", "value"].join("-");

const exported = async (): Promise<KitroomBundle> => parseBundle(JSON.stringify(await buildBundle(team, await bundleCandidates(team), { name: "Team standard" })));

async function adopt(bundle: KitroomBundle, typed: Record<string, string> = {}) {
  const choices = await standardChoices(me, bundle);
  const plan = await planBundleImport(me, bundle, choices);
  const values = { ...(await standardSecretValues(me, bundle)), ...typed };
  await commitBundleImport(me, bundle, choices, values, plan.token);
  await saveStandard(me, bundle, { kind: "file" });
  return choices;
}

const body = async (ctx: PathContext, name: string) => (await listAgents(ctx)).find((a) => a.name === name)?.body.trim();

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-standard-"));
  team = { home: join(root, "team"), project: "", env: {} };
  me = { home: join(root, "me"), project: "", env: {} };
  await saveAgent(team, { name: "rev", description: "Reviewer", body: "Review v1.", targets: ["claude"] });
  await saveAgent(team, { name: "tester", description: "Tests", body: "Test v1.", targets: ["claude"] });
  await saveSkill(team, { name: "lint", description: "Lints", body: "Lint v1.", targets: ["claude"] });
  await saveMcpServer(team, { name: "github", transport: "stdio", command: "npx", args: ["gh"], env: { GITHUB_TOKEN: "TEAM_VALUE" }, targets: ["claude"] });
  await saveManagedPermissions(team, { allow: ["Bash(npm test:*)"], ask: [], deny: [] });
  await saveAgent(me, { name: "mine", description: "Mine", body: "Only mine.", targets: ["claude"] });
});

afterEach(() => rm(root, { recursive: true, force: true }));

test("adopting a standard adds its items under the user's own, and the report shows where each came from", async () => {
  const v1 = await exported();
  await adopt(v1, { "mcp:github:GITHUB_TOKEN": secret });
  if (process.platform !== "win32") assert.equal((await stat(join(me.home, ".kitroom", "standard", "standard.json"))).mode & 0o777, 0o600);
  assert.equal((await readStandard(me))?.info.name, "Team standard");

  let report = (await standardReport(me))!;
  assert.deepEqual(
    report.items.map((i) => `${choiceKey(i)}=${i.status}`),
    ["agent:rev=same", "agent:tester=same", "skill:lint=same", "mcp:github=same", "permissions:permissions=same"],
  );
  assert.deepEqual(report.own, [{ kind: "agent", id: "mine" }]);
  assert.ok(!JSON.stringify(report).includes(secret));

  // The user changes one item and adds a permission.
  await saveAgent(me, { name: "tester", description: "Tests", body: "My tests.", targets: ["claude"] }, "tester");
  await saveManagedPermissions(me, { allow: ["Bash(npm test:*)", "Bash(ls:*)"], ask: [], deny: [] });
  report = (await standardReport(me))!;
  const by = Object.fromEntries(report.items.map((i) => [choiceKey(i), i]));
  assert.equal(by["agent:tester"]!.status, "changed");
  assert.match(by["agent:tester"]!.mine!, /My tests/);
  assert.match(by["agent:tester"]!.standard!, /Test v1/);
  assert.equal(by["permissions:permissions"]!.status, "same");
  assert.deepEqual(await standardOrigins(me), {
    "agent:rev": "standard",
    "agent:tester": "changed",
    "skill:lint": "standard",
    "mcp:github": "standard",
    "permissions:permissions": "standard",
  });
});

test("a new version updates what the user left alone and keeps what they changed or removed", async () => {
  await adopt(await exported(), { "mcp:github:GITHUB_TOKEN": secret });
  await saveAgent(me, { name: "tester", description: "Tests", body: "My tests.", targets: ["claude"] }, "tester");
  await deleteSkill(me, "lint");

  await saveAgent(team, { name: "rev", description: "Reviewer", body: "Review v2.", targets: ["claude"] }, "rev");
  await saveAgent(team, { name: "tester", description: "Tests", body: "Test v2.", targets: ["claude"] }, "tester");
  await saveAgent(team, { name: "docs", description: "Docs", body: "Docs v2.", targets: ["claude"] });
  await saveSkill(team, { name: "lint", description: "Lints", body: "Lint v2.", targets: ["claude"] }, "lint");
  await saveMcpServer(team, { name: "github", transport: "stdio", command: "npx", args: ["gh", "--v2"], env: { GITHUB_TOKEN: "TEAM_VALUE" }, targets: ["claude"] });
  await saveManagedPermissions(team, { allow: ["Bash(npm test:*)"], ask: [], deny: ["Read(./.env)"] });
  const v2 = await exported();

  const choices = await adopt(v2);
  assert.deepEqual(choices["agent:rev"], { include: true, overwrite: true });
  assert.deepEqual(choices["agent:tester"], { include: true, overwrite: false });
  assert.deepEqual(choices["skill:lint"], { include: false, overwrite: false });
  assert.deepEqual(choices["agent:docs"], { include: true, overwrite: false });
  assert.deepEqual(choices["permissions:permissions"], { include: true, overwrite: false });

  assert.equal(await body(me, "rev"), "Review v2.");
  assert.equal(await body(me, "tester"), "My tests.");
  assert.equal(await body(me, "docs"), "Docs v2.");
  assert.equal(await body(me, "mine"), "Only mine.");
  assert.ok(!(await listSkills(me)).some((s) => s.name === "lint"));
  // The server follows the new standard and keeps the value typed for it.
  const github = (await readManagedMcp(me))!.find((s) => s.name === "github")!;
  assert.deepEqual(github.args, ["gh", "--v2"]);
  assert.equal(github.env?.GITHUB_TOKEN, secret);

  const report = (await standardReport(me))!;
  const by = Object.fromEntries(report.items.map((i) => [choiceKey(i), i.status]));
  assert.equal(by["agent:tester"], "changed");
  assert.equal(by["skill:lint"], "missing");
  assert.equal(by["mcp:github"], "same");
  assert.equal(by["permissions:permissions"], "same");

  await clearStandard(me);
  assert.equal(await readStandard(me), null);
  assert.equal(await standardReport(me), null);
  assert.equal(await body(me, "rev"), "Review v2.");
});

test("a proposal is the standard with the chosen items of mine, secrets as references", async () => {
  await adopt(await exported(), { "mcp:github:GITHUB_TOKEN": secret });
  const rev = (await listAgents(me)).find((a) => a.name === "rev")!;
  await saveAgent(me, { ...rev, body: "Review v1, plus mine." }, "rev");
  await saveAgent(me, { name: "private", description: "Not proposed", body: "Keep.", targets: ["claude"] });

  const proposal = parseBundle(JSON.stringify(await proposeStandard(me, [{ kind: "agent", id: "rev" }, { kind: "agent", id: "mine" }])));
  assert.equal(proposal.name, "Team standard");
  // Read the proposal the way a teammate would.
  const other: PathContext = { home: join(root, "other"), project: "", env: {} };
  const first = await planBundleImport(other, proposal, {});
  assert.deepEqual(first.items.map((i) => `${i.kind}:${i.id}`).sort(), ["agent:mine", "agent:rev", "agent:tester", "mcp:github", "permissions:permissions", "skill:lint"]);
  const all = Object.fromEntries(first.items.map((i) => [choiceKey(i), { include: true, overwrite: true }]));
  await commitBundleImport(other, proposal, all, {}, (await planBundleImport(other, proposal, all)).token);
  assert.equal(await body(other, "rev"), "Review v1, plus mine.");
  assert.equal(await body(other, "tester"), "Test v1.");
  assert.equal(await body(other, "mine"), "Only mine.");
  assert.equal(await body(other, "private"), undefined);
  const text = JSON.stringify(proposal);
  assert.ok(!text.includes(secret) && !text.includes("TEAM_VALUE"));
  assert.ok(text.includes("${GITHUB_TOKEN}"));

  await assert.rejects(proposeStandard(me, []));
  await clearStandard(me);
  await assert.rejects(proposeStandard(me, [{ kind: "agent", id: "mine" }]), /no standard/);
});

test("sending to the git repository pushes the standard with my picks and follows the new version (#29)", async () => {
  const env = { ...process.env, GIT_AUTHOR_NAME: "me", GIT_AUTHOR_EMAIL: "me@example.com", GIT_COMMITTER_NAME: "me", GIT_COMMITTER_EMAIL: "me@example.com" };
  const run = (args: string[], cwd: string) => execFileSync("git", args, { cwd, env });
  const git = gitRunner(env);
  const v1 = await exported();
  const work = join(root, "work");
  await mkdir(join(work, "kitroom"), { recursive: true });
  run(["init", "-q", "-b", "main"], work);
  await writeFile(join(work, "kitroom", "team.json"), JSON.stringify(v1));
  run(["add", "."], work);
  run(["commit", "-q", "-m", "v1"], work);
  const remote = join(root, "remote.git");
  run(["clone", "-q", "--bare", work, remote], root);
  const fetched = await fetchGitBundle({ url: remote, path: "kitroom/team.json" }, git);
  await adopt(fetched.bundle, { "mcp:github:GITHUB_TOKEN": secret });
  await saveStandard(me, fetched.bundle, { kind: "git", url: remote, path: "kitroom/team.json", commit: fetched.commit });

  await saveAgent(me, { name: "rev", description: "Reviewer", body: "Review v1, my way.", targets: ["claude"] }, "rev");
  const { plan, bundle } = await planStandardPush(me, [{ kind: "agent", id: "rev" }, { kind: "agent", id: "mine" }]);
  assert.equal(plan.unchanged, false);
  assert.match(plan.after, /Review v1, my way\./);
  assert.match(plan.after, /Only mine\./);
  assert.doesNotMatch(plan.after + JSON.stringify(bundle), new RegExp(secret));
  const commit = await pushStandard(me, bundle, git);

  // The repository has it; this scope now follows that commit, and my items match the standard.
  const back = await fetchGitBundle({ url: remote, path: "kitroom/team.json" }, git);
  assert.equal(back.commit, commit);
  assert.match(Object.values(back.bundle.files).join("\n"), /Review v1, my way\./);
  const info = (await readStandard(me))!.info;
  assert.equal(info.source.kind === "git" && info.source.commit, commit);
  assert.equal((await standardReport(me))!.items.find((i) => i.kind === "agent" && i.id === "rev")?.status, "same");
  // Sending the same again is refused as having nothing new.
  await assert.rejects(pushStandard(me, bundle, git), /Nothing to send/);
});
