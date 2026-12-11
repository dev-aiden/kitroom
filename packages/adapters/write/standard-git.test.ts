import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { bundleAsText, checkGitSource, fetchGitBundle, gitRunner, pushGitBundle, sameBundle } from "./standard-git";

let root: string, repo: string;
const git = gitRunner(process.env);
const run = (args: string[], cwd: string) => execFileSync("git", args, { cwd, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
const bundle = (body: string) => JSON.stringify({ format: "kitroom-bundle", version: 1, name: "Team", createdAt: "", items: [], files: { "rules/root.md": body }, secrets: [] });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-stdgit-"));
  repo = join(root, "team");
  await mkdir(join(repo, "kitroom"), { recursive: true });
  run(["init", "-q", "-b", "main"], repo);
  await writeFile(join(repo, "kitroom", "team.json"), bundle("Team rules v1.\n"));
  run(["add", "."], repo);
  run(["commit", "-q", "-m", "v1"], repo);
});

afterEach(() => rm(root, { recursive: true, force: true }));

test("checkGitSource accepts usual addresses and refuses risky ones", () => {
  assert.deepEqual(checkGitSource({ url: " https://github.com/team/settings.git ", path: "./kitroom/team.json", ref: "" }), { url: "https://github.com/team/settings.git", path: "kitroom/team.json" });
  assert.equal(checkGitSource({ url: "git@github.com:team/settings.git", path: "a.json", ref: "release/1.0" }).ref, "release/1.0");
  assert.ok(checkGitSource({ url: "ssh://git@host/x.git", path: "a.json" }));
  assert.ok(checkGitSource({ url: "/srv/git/settings", path: "a.json" }));
  const bad = (url: string, path = "a.json", ref?: string) => () => checkGitSource({ url, path, ref });
  assert.throws(bad("ext::sh -c touch% /tmp/x"));
  assert.throws(bad("--upload-pack=touch /tmp/x"));
  assert.throws(bad("ssh://-oProxyCommand=touch%20x/y"));
  assert.throws(bad("ssh://git@-oProxyCommand=x/y"));
  assert.throws(bad("http://example.com/x.git"));
  assert.throws(bad(["https://user", "pass@example.com/x.git"].join(":")), /password/);
  assert.throws(bad("https://example.com/x.git", "../x.json"));
  assert.throws(bad("https://example.com/x.git", "/etc/x.json"));
  assert.throws(bad("https://example.com/x.git", "x.txt"));
  assert.throws(bad("https://example.com/x.git", "a.json", "--evil"));
});

test("fetches the bundle file from a repository and leaves nothing behind", async () => {
  const first = await fetchGitBundle({ url: repo, path: "kitroom/team.json" }, git);
  assert.equal(first.bundle.files["rules/root.md"], "Team rules v1.\n");
  assert.match(first.commit, /^[0-9a-f]{40}$/);
  const again = await fetchGitBundle({ url: repo, path: "kitroom/team.json", ref: "main" }, git);
  assert.ok(sameBundle(first.bundle, again.bundle));

  await writeFile(join(repo, "kitroom", "team.json"), bundle("Team rules v2.\n"));
  run(["commit", "-q", "-am", "v2"], repo);
  const second = await fetchGitBundle({ url: repo, path: "kitroom/team.json" }, git);
  assert.ok(!sameBundle(first.bundle, second.bundle));
  assert.notEqual(second.commit, first.commit);
});

test("refuses a missing file, a link pointing outside, and a missing branch", async () => {
  await assert.rejects(fetchGitBundle({ url: repo, path: "kitroom/none.json" }, git), /no file/);
  // Making links needs extra rights on Windows; the check itself is the same everywhere.
  if (process.platform !== "win32") {
    await symlink("/etc/hostname", join(repo, "kitroom", "link.json"));
    run(["add", "."], repo);
    run(["commit", "-q", "-m", "link"], repo);
    // Checked out as a plain file holding the link text: not a bundle.
    await assert.rejects(fetchGitBundle({ url: repo, path: "kitroom/link.json" }, git), /not a Kitroom bundle/);
  }
  await assert.rejects(fetchGitBundle({ url: repo, path: "kitroom/team.json", ref: "nope" }, git), /^Error: git:/);
});

test("sends a new version as one commit, and refuses when the branch moved on", async () => {
  const remote = join(root, "remote.git");
  run(["clone", "-q", "--bare", repo, remote], root);
  const env = { ...process.env, GIT_AUTHOR_NAME: "me", GIT_AUTHOR_EMAIL: "me@example.com", GIT_COMMITTER_NAME: "me", GIT_COMMITTER_EMAIL: "me@example.com" };
  const g = gitRunner(env);
  const { bundle: v1, commit } = await fetchGitBundle({ url: remote, path: "kitroom/team.json" }, g);
  const next = { ...v1, files: { "rules/root.md": "Team rules v2.\n" } };
  const pushed = await pushGitBundle({ url: remote, path: "kitroom/team.json" }, JSON.stringify(next), commit, "Kitroom: update kitroom/team.json", g);
  const after = await fetchGitBundle({ url: remote, path: "kitroom/team.json" }, g);
  assert.equal(after.commit, pushed);
  assert.equal(after.bundle.files["rules/root.md"], "Team rules v2.\n");
  assert.equal(execFileSync("git", ["log", "-1", "--format=%an %s", "main"], { cwd: remote }).toString().trim(), "me Kitroom: update kitroom/team.json");
  // Another computer pushed in between: the old commit is refused, nothing forced.
  await assert.rejects(pushGitBundle({ url: remote, path: "kitroom/team.json" }, "{}", commit, "x", g), /newer version/);
  assert.equal(execFileSync("git", ["rev-parse", "main"], { cwd: remote }).toString().trim(), pushed);
  // A new file path is created; a tag cannot be sent to.
  await pushGitBundle({ url: remote, path: "personal/me.json" }, "{}", pushed, "add", g);
  run(["tag", "v1", "main"], remote);
  const tagged = (await fetchGitBundle({ url: remote, path: "kitroom/team.json", ref: "v1" }, g)).commit;
  await assert.rejects(pushGitBundle({ url: remote, path: "kitroom/team.json", ref: "v1" }, "{}", tagged, "x", g), /tag/);
  assert.match(bundleAsText(next), /=== rules\/root\.md ===\nTeam rules v2\./);
});
