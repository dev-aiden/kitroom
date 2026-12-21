import { test } from "node:test";
import assert from "node:assert/strict";
import { isLocalUrl, previewUrl } from "../shared/preview-url";

test("only this computer's own servers are local", () => {
  for (const ok of ["http://localhost:3000/", "https://localhost/x", "http://127.0.0.1:8080", "http://127.1.2.3/", "http://[::1]:5173/", "http://app.localhost:3000/"]) {
    assert.ok(isLocalUrl(ok), ok);
  }
  for (const bad of [
    "https://example.com",
    "http://localhost.example.com/",
    "http://127.0.0.1.nip.io/",
    "http://192.168.0.10:3000",
    "http://10.0.0.1",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "http://user:pw@localhost/",
    "http://128.0.0.1/",
    "",
    42,
  ]) {
    assert.equal(isLocalUrl(bad), false, String(bad));
  }
});

test("address bar input", () => {
  assert.equal(previewUrl("3000"), "http://localhost:3000/");
  assert.equal(previewUrl("localhost:5173/docs"), "http://localhost:5173/docs");
  assert.equal(previewUrl("http://0.0.0.0:8000/"), "http://localhost:8000/");
  assert.equal(previewUrl("  https://127.0.0.1:4443  "), "https://127.0.0.1:4443/");
  assert.equal(previewUrl("example.com"), null);
  assert.equal(previewUrl("https://github.com"), null);
  assert.equal(previewUrl(""), null);
});
