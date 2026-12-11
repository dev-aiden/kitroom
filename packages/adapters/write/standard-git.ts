// A standard kept in a git repository (#28). Optional: only used when the user
// enters a repository, and only when they press a button. Kitroom runs the
// user's own `git` (with their own credential setup, which it never reads) to
// make a shallow copy in a temporary folder, reads the one bundle file, and
// deletes the copy. The bundle then goes through the normal standard flow:
// import dialog → Kitroom's lists → "Preview & apply".
//
// The repository is untrusted: no submodules, no hooks (a clone never runs the
// repository's hooks), symlinks checked out as plain files, only the named file
// read, and only inside the copy.
import { execFile } from "node:child_process";
import { lstat, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import type { KitroomBundle } from "./bundle";
import { parseBundle } from "./bundle-import";

export interface GitStandardSource {
  /** https://…, ssh://…, user@host:path, or a folder on this computer. */
  url: string;
  /** The bundle file inside the repository, e.g. `kitroom/team.json`. */
  path: string;
  /** Branch or tag; the repository's default branch when empty. */
  ref?: string;
}

const MAX_BYTES = 20 * 1024 * 1024;

/** Checks what the user typed. Throws with a readable reason. */
export function checkGitSource(input: GitStandardSource): GitStandardSource {
  const url = input.url.trim();
  const path = input.path.trim().replace(/^\.\//, "");
  const ref = input.ref?.trim() || undefined;
  if (!url) throw new Error("Enter the repository address.");
  if (url.startsWith("-") || /\s/.test(url)) throw new Error("This repository address is not valid.");
  const https = /^https:\/\/([^/]+)\/.+/.exec(url);
  const ssh = /^ssh:\/\/[^/]+\/.+/.test(url);
  const scp = /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^/].*/.test(url);
  const local = /^(\/|[A-Za-z]:[\\/])/.test(url);
  if (!https && !ssh && !scp && !local) throw new Error("Use an https://, ssh:// or user@host:path address, or a folder on this computer.");
  // A host that looks like an option (ssh://-oProxyCommand=…) would reach ssh as one. git refuses it too.
  if (/^(?:ssh|https):\/\/(?:[^/@]*@)?-/.test(url)) throw new Error("This repository address is not valid.");
  // A password or token in the address would be saved with the standard.
  if (https && https[1]!.includes("@")) throw new Error("Leave the user name and password out of the address; git asks its own credential helper.");
  if (!path || path.startsWith("/") || path.includes("\\") || path.split("/").some((s) => s === "" || s === "." || s === "..")) {
    throw new Error("Enter the bundle file's path inside the repository, e.g. kitroom/team.json.");
  }
  if (!path.endsWith(".json")) throw new Error("The bundle file is a .json file.");
  if (ref !== undefined && (!/^[A-Za-z0-9._/-]+$/.test(ref) || ref.startsWith("-") || ref.includes(".."))) throw new Error("This branch or tag name is not valid.");
  return { url, path, ...(ref ? { ref } : {}) };
}

/** Runs git. `env` should carry the PATH that finds it. */
export type GitRunner = (args: string[], cwd: string) => Promise<string>;

export function gitRunner(env: Record<string, string | undefined>): GitRunner {
  return (args, cwd) =>
    new Promise((resolve, reject) => {
      execFile(
        "git",
        args,
        {
          cwd,
          timeout: 120_000,
          maxBuffer: 1024 * 1024,
          // Never wait for a password prompt: the window has no terminal for it.
          env: { ...env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "" },
          windowsHide: true,
        },
        (err, stdout, stderr) => {
          if (!err) return resolve(stdout);
          const code = (err as NodeJS.ErrnoException).code;
          if (code === "ENOENT") return reject(new Error("git was not found. Install git, or choose the bundle file instead."));
          const last = String(stderr).trim().split("\n").filter(Boolean).pop() ?? err.message;
          reject(new Error(`git: ${last.slice(0, 300)}`));
        },
      );
    });
}

/**
 * Fetches the bundle file from the repository (shallow, into a temporary folder that
 * is removed afterwards). Returns the bundle and the commit it came from.
 */
export async function fetchGitBundle(source: GitStandardSource, git: GitRunner): Promise<{ bundle: KitroomBundle; commit: string }> {
  const src = checkGitSource(source);
  const tmp = await mkdtemp(join(tmpdir(), "kitroom-git-"));
  try {
    const dir = join(tmp, "repo");
    await git(
      [
        "-c", "protocol.ext.allow=never",
        "-c", "core.symlinks=false",
        "clone", "--depth", "1", "--single-branch", "--no-tags", "--no-recurse-submodules",
        ...(src.ref ? ["--branch", src.ref] : []),
        "--", src.url, dir,
      ],
      tmp,
    );
    const commit = (await git(["rev-parse", "HEAD"], dir)).trim();
    const root = await realpath(dir);
    const file = join(dir, ...src.path.split("/"));
    const info = await lstat(file).catch(() => null);
    if (!info || !info.isFile()) throw new Error(`The repository has no file ${src.path}.`);
    if (!(await realpath(file)).startsWith(root + sep)) throw new Error(`The repository has no file ${src.path}.`);
    if (info.size > MAX_BYTES) throw new Error("This bundle is too large (over 20 MB).");
    return { bundle: parseBundle(await readFile(file, "utf8")), commit };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** Whether two bundles hold the same settings (ignoring when they were made). */
export function sameBundle(a: KitroomBundle, b: KitroomBundle): boolean {
  const files = (x: KitroomBundle) => JSON.stringify(Object.entries(x.files).sort(([p], [q]) => p.localeCompare(q)));
  return files(a) === files(b) && a.name === b.name && (a.description ?? "") === (b.description ?? "");
}
