import assert from "node:assert/strict";
import test from "node:test";
import { api } from "../src/api.ts";

test("validate, publish and sign-out send no JSON header without a body", async (t) => {
  const requests: Request[] = [];
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    requests.push(new Request(new URL(path, "https://example.test"), init));
    return Response.json({ ok: true, version: 1, errors: [], warnings: [] });
  });
  await api.validate("trail");
  await api.publish("trail");
  await api.logout();
  assert.deepEqual(
    requests.map((r) => new URL(r.url).pathname),
    [
      "/console-api/tracks/trail/validate",
      "/console-api/tracks/trail/publish",
      "/console-api/logout",
    ],
  );
  for (const request of requests) {
    assert.equal(request.method, "POST");
    assert.equal(request.body, null);
    assert.equal(request.headers.has("content-type"), false);
  }
  await api.setHidden("session", true);
  const body = requests.at(-1)!;
  assert.equal(body.headers.get("content-type"), "application/json");
  assert.deepEqual(await body.json(), { hidden: true });
});
