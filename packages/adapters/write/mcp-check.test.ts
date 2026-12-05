import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import type { ManagedMcpServer } from "@kitroom/model";
import { checkMcpServers } from "./mcp-check";

const stdio = (name: string, command: string, extra: Partial<ManagedMcpServer> = {}): ManagedMcpServer => ({ name, transport: "stdio", command, targets: ["claude"], ...extra });
const http = (name: string, url: string): ManagedMcpServer => ({ name, transport: "http", url, targets: ["claude"] });

test("checkMcpServers: finds commands that are not on PATH or not on disk", async () => {
  const root = await mkdtemp(join(tmpdir(), "kitroom-mcp-check-"));
  const bin = join(root, "bin");
  const project = join(root, "proj");
  await mkdir(bin);
  await mkdir(join(project, "scripts"), { recursive: true });
  const exe = process.platform === "win32" ? "mytool.cmd" : "mytool";
  await writeFile(join(bin, exe), "");
  await chmod(join(bin, exe), 0o755);
  await writeFile(join(project, "scripts", "server.js"), "");

  const servers = [
    stdio("ok", "mytool"),
    stdio("missing", "no-such-tool-kitroom"),
    stdio("abs-ok", join(bin, exe)),
    stdio("abs-missing", join(root, "nope", "server")),
    stdio("rel-ok", "./scripts/server.js"),
    stdio("rel-missing", "./scripts/gone.js"),
    stdio("var", "${HOME}/bin/x"),
    stdio("tilde", "~/bin/x"),
    stdio("cwd", "./x.js", { codexExtra: { cwd: "/elsewhere" } }),
    http("url-ok", "https://example.com/mcp"),
    http("url-var", "${MCP_URL}"),
    http("url-bad", "example.com/mcp"),
    http("url-ftp", "ftp://example.com"),
  ];
  const env = { PATH: [join(root, "empty"), bin].join(delimiter), PATHEXT: ".EXE;.CMD", project };
  assert.deepEqual(await checkMcpServers(servers, env), [
    { name: "missing", kind: "command-not-found" },
    { name: "abs-missing", kind: "file-not-found" },
    { name: "rel-missing", kind: "file-not-found" },
    { name: "url-bad", kind: "bad-url" },
    { name: "url-ftp", kind: "bad-url" },
  ]);

  // Globally, relative commands depend on where the tool starts: not judged.
  const global = await checkMcpServers([stdio("rel", "./scripts/gone.js")], { ...env, project: "" });
  assert.deepEqual(global, []);
});

test("checkMcpServers: Windows looks up PATHEXT extensions", async () => {
  const bin = await mkdtemp(join(tmpdir(), "kitroom-mcp-win-"));
  await writeFile(join(bin, "npx.CMD"), "");
  const env = { PATH: bin, PATHEXT: ".EXE;.CMD", project: "", platform: "win32" as const };
  assert.deepEqual(await checkMcpServers([stdio("npx", "npx")], env), []);
  assert.deepEqual(await checkMcpServers([stdio("uvx", "uvx")], env), [{ name: "uvx", kind: "command-not-found" }]);
});
