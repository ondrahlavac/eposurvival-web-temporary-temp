import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPairSync } from "node:crypto";
import { createSurveyHandler } from "../netlify/functions/pozavodni-anketa.mjs";
import { claimSubmission, releaseSubmission, SURVEY_COOLDOWN_MS } from "../netlify/lib/survey-rate-limit.mjs";

// Models the store's atomic conditional writes across independent handlers.
function memoryStore() {
  const entries = new Map();
  let version = 0;
  return {
    entries,
    async getWithMetadata(key) { return entries.get(key) || null; },
    async setJSON(key, data, options) {
      const current = entries.get(key);
      if ((options.onlyIfNew && current) ||
          (options.onlyIfMatch && current?.etag !== options.onlyIfMatch)) {
        return { modified: false };
      }
      const etag = String(++version);
      entries.set(key, { data, etag });
      return { modified: true, etag };
    },
  };
}

const identity = { secret: "test-survey-secret", surveyId: "2026", ip: "192.0.2.1", userAgent: "Test browser" };
const ratings = Object.fromEntries([
  "info_pred", "registracni_system", "kancelar", "info_misto", "ubytovani",
  "doprovodne_sluzby", "zavod_celkove", "discipliny", "mapy_trat", "bezpecnost",
  "vysledky", "program", "vyhlaseni", "dojem", "znovu", "doporuceni",
].map(field => [field, 7]));

function request(payload = ratings, headers = {}) {
  return new Request("https://example.test/api/pozavodni-anketa", {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": identity.userAgent, ...headers },
    body: JSON.stringify(payload),
  });
}

process.env.SURVEY_HASH_SECRET = identity.secret;

test("ten simultaneous submissions across handlers append exactly one row", async () => {
  const store = memoryStore();
  const rows = [];
  const responses = await Promise.all(Array.from({ length: 10 }, () => {
    const handler = createSurveyHandler({ getRateLimitStore: () => store, appendRow: async row => { rows.push(row); } });
    return handler(request({ ...ratings, browser_id: "old-or-forged-id" }), { ip: identity.ip });
  }));
  assert.equal(responses.filter(r => r.status === 200).length, 1);
  assert.equal(responses.filter(r => r.status === 429).length, 9);
  assert.ok(Number(responses.find(r => r.status === 429).headers.get("Retry-After")) > 0);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].slice(1, 5), ["", "", "", ""]);
  assert.equal(rows[0][7], 7);
  assert.equal(rows[0].length, 40);
  const stored = JSON.stringify([...store.entries]);
  for (const raw of [identity.ip, identity.userAgent, "old-or-forged-id"]) {
    assert.ok(!stored.includes(raw));
    assert.ok(!JSON.stringify(rows).includes(raw));
  }
});

test("rolling 24-hour limit crosses midnight and renews atomically at expiry", async () => {
  const store = memoryStore();
  const now = Date.parse("2026-12-14T23:59:59Z");
  assert.equal((await claimSubmission({ ...identity, store, now })).allowed, true);
  assert.equal((await claimSubmission({ ...identity, store, now: now + 2000 })).allowed, false);
  const attempts = await Promise.all(Array.from({ length: 10 }, () =>
    claimSubmission({ ...identity, store, now: now + SURVEY_COOLDOWN_MS })));
  assert.equal(attempts.filter(r => r.allowed).length, 1);
});

test("separate IPs, browsers and surveys have independent limits", async () => {
  const store = memoryStore();
  for (const change of [{}, { ip: "192.0.2.2" }, { userAgent: "Other browser" }, { surveyId: "2027" }]) {
    assert.equal((await claimSubmission({ ...identity, ...change, store })).allowed, true);
  }
});

test("stale release cannot remove a newer claim", async () => {
  const store = memoryStore();
  const first = await claimSubmission({ ...identity, store, now: 1000 });
  const next = await claimSubmission({ ...identity, store, now: 1000 + SURVEY_COOLDOWN_MS });
  await releaseSubmission(store, first);
  assert.equal(store.entries.get(next.key).etag, next.etag);
});

test("known save failure permits retry; ambiguous failure keeps duplicate protection", async t => {
  t.mock.method(console, "error", () => {});
  for (const ambiguous of [false, true]) {
    const store = memoryStore();
    let attempts = 0;
    const handler = createSurveyHandler({
      getRateLimitStore: () => store,
      appendRow: async () => {
        if (++attempts === 1) {
          throw Object.assign(new Error("Save failed"), { mayHaveBeenSaved: ambiguous });
        }
      },
    });
    assert.equal((await handler(request(), { ip: identity.ip })).status, 502);
    assert.equal((await handler(request(), { ip: identity.ip })).status, ambiguous ? 429 : 200);
  }
});

test("unavailable limiter and missing trusted IP fail closed; forwarded header cannot spoof identity", async t => {
  t.mock.method(console, "error", () => {});
  let saved = 0;
  const store = memoryStore();
  const handler = createSurveyHandler({ getRateLimitStore: () => store, appendRow: async () => { saved++; } });
  assert.equal((await handler(request(ratings, { "X-Forwarded-For": identity.ip }), {})).status, 503);
  assert.equal(saved, 0);
  assert.equal((await handler(request(ratings, { "X-Forwarded-For": "192.0.2.2" }), { ip: identity.ip })).status, 200);
  assert.equal((await handler(request(ratings, { "X-Forwarded-For": "192.0.2.3" }), { ip: identity.ip })).status, 429);
  const unavailable = createSurveyHandler({ getRateLimitStore: () => { throw new Error("Unavailable"); }, appendRow: async () => { saved++; } });
  assert.equal((await unavailable(request(), { ip: identity.ip })).status, 503);
  assert.equal(saved, 1);
});

test("invalid and honeypot requests do not reserve the visitor's limit", async () => {
  const store = memoryStore();
  let saved = 0;
  const handler = createSurveyHandler({ getRateLimitStore: () => store, appendRow: async () => { saved++; } });
  assert.equal((await handler(request({}), { ip: identity.ip })).status, 400);
  assert.equal((await handler(request({ ...ratings, website: "spam" }), { ip: identity.ip })).status, 200);
  assert.equal(store.entries.size, 0);
  assert.equal(saved, 0);
});

test("2027 defaults append 40 columns to the quoted numeric sheet and use a separate survey identity", async t => {
  const names = ["SURVEY_SPREADSHEET_ID", "GOOGLE_PRIVATE_KEY", "SURVEY_SHEET_NAME", "SURVEY_ID"];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  });
  process.env.SURVEY_SPREADSHEET_ID = "test-spreadsheet";
  process.env.GOOGLE_PRIVATE_KEY = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  }).privateKey;
  delete process.env.SURVEY_SHEET_NAME;
  delete process.env.SURVEY_ID;

  const store = memoryStore();
  // A 2026 response must not block the new survey, even inside its cooldown.
  await claimSubmission({ ...identity, surveyId: "epo-survival-2026", store });
  const writes = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "test-access-token" });
    }
    assert.ok(url.startsWith("https://sheets.googleapis.com/v4/spreadsheets/test-spreadsheet/values/"));
    writes.push({ url: decodeURIComponent(url), body: JSON.parse(options.body) });
    return Response.json({ updates: { updatedRows: 1 } });
  });
  const handler = createSurveyHandler({ getRateLimitStore: () => store });
  assert.equal((await handler(request(), { ip: identity.ip })).status, 200);
  assert.equal(writes.length, 1);
  assert.ok(writes[0].url.includes("/values/'2027'!A:AN:append?"));
  assert.equal(writes[0].body.values[0].length, 40);
  assert.equal((await handler(request(), { ip: identity.ip })).status, 429);

  process.env.SURVEY_SHEET_NAME = "Test's survey";
  process.env.SURVEY_ID = "preview-survey";
  assert.equal((await handler(request(), { ip: identity.ip })).status, 200);
  assert.ok(writes[1].url.includes("/values/'Test''s survey'!A:AN:append?"));
});

test("runtime deploy context reaches the rate-limit store factory", async () => {
  const store = memoryStore();
  const context = { ip: identity.ip, deploy: { context: "deploy-preview" } };
  const handler = createSurveyHandler({
    getRateLimitStore: received => {
      assert.equal(received, context);
      return store;
    },
    appendRow: async () => {},
  });
  assert.equal((await handler(request(), context)).status, 200);
});
