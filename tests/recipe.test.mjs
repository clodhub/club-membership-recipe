import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("the recipe composes separate domain classes and an account-free default", async () => {
  const recipe = JSON.parse(await readFile(new URL("../recipe.json", import.meta.url), "utf8"));
  assert.equal(recipe.name, "pkg:clod/com.clodhub/club-membership-recipe");
  assert.deepEqual(recipe.components.map(slot => slot.id), ["state", "capacity", "memberships", "events", "registrations", "attendance"]);
  assert.equal(recipe.components[0].preferred.name, "pkg:clod/com.clodhub/sqlite-state");
  assert.equal(recipe.tests.defaultAnswers.mode, "demo");
});

test("application persistence uses the provider's public entry module", async () => {
  const source = await readFile(new URL("../implementation/club.mjs", import.meta.url), "utf8");
  assert.ok(source.includes('"./components/state/server/index.mjs"'));
  assert.ok(source.includes('server.listen(port, "127.0.0.1"'));
  assert.ok(source.includes('settings.mode === "live"'));
});
