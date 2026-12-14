import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

const html = await readFile(new URL("../pozavodni-anketa.html", import.meta.url), "utf8");
const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)[1];

function setup(fetchResponse, storageBlocked = false) {
  const removed = [];
  const calls = [];
  const classes = new Set();
  const button = { disabled: false, textContent: "Odeslat anketu" };
  const status = {};
  let submit;
  const form = {
    action: "https://example.test/api/pozavodni-anketa",
    classList: { add: name => classes.add(name) },
    querySelector: selector => selector === ".survey-status" ? status : button,
    addEventListener: (name, callback) => { if (name === "submit") submit = callback; },
  };
  runInNewContext(script, {
    document: { querySelector: () => form, querySelectorAll: () => [] },
    localStorage: {
      removeItem: key => { if (storageBlocked) throw new Error("Blocked"); removed.push(key); },
      getItem: () => { throw new Error("Storage must not be read"); },
      setItem: () => { throw new Error("Storage must not be written"); },
    },
    FormData: class { forEach(callback) { callback("7", "dojem"); } },
    fetch: async (url, options) => { calls.push({ url, options }); return fetchResponse(); },
  });
  return { removed, calls, classes, button, status, submit: () => submit({ preventDefault() {} }) };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test("form removes legacy ID, sends no identifier, and blocks repeats while pending and after success", async () => {
  const form = setup(() => new Response('{"ok":true}', { status: 200 }));
  assert.deepEqual(form.removed, ["epo_survival_survey_browser_id"]);
  form.submit();
  form.submit();
  assert.equal(form.calls.length, 1);
  assert.deepEqual(JSON.parse(form.calls[0].options.body), { dojem: "7" });
  await flush();
  assert.equal(form.status.textContent, "Děkujeme, anketa byla odeslána.");
  assert.equal(form.button.disabled, true);
  assert.equal(form.button.textContent, "Anketa odeslána");
  form.submit();
  assert.equal(form.calls.length, 1);
});

test("429 displays cooldown and allows a later attempt even when localStorage is blocked", async () => {
  const form = setup(() => new Response("", { status: 429, headers: { "Retry-After": "90" } }), true);
  form.submit();
  await flush();
  assert.match(form.status.textContent, /za 2 min\./);
  assert.equal(form.button.disabled, false);
  assert.equal(form.classes.has("survey-submitted"), false);
  form.submit();
  assert.equal(form.calls.length, 2);
  await flush();
});

test("network errors show Czech feedback and re-enable sending", async () => {
  const form = setup(() => { throw new TypeError("Failed to fetch"); });
  form.submit();
  await flush();
  assert.equal(form.status.textContent, "Odeslání se nepodařilo. Zkuste to prosím znovu později.");
  assert.equal(form.button.disabled, false);
});
