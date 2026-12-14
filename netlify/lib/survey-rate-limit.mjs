import { createHmac } from "node:crypto";

export const SURVEY_COOLDOWN_MS = 24 * 60 * 60 * 1000;

// Store only a survey-specific keyed hash and an expiry, never the source data.
export async function claimSubmission({ store, secret, surveyId, ip, userAgent, now = Date.now() }) {
  if (!secret || !ip) {
    throw new Error("Survey rate limiter requires a secret and a trusted client IP.");
  }

  const key = createHmac("sha256", secret)
    .update(JSON.stringify([surveyId, ip, userAgent]))
    .digest("hex");

  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await store.getWithMetadata(key, { type: "json" });
    if (existing && existing.data.expiresAt > now) {
      return { allowed: false, retryAfter: Math.ceil((existing.data.expiresAt - now) / 1000) };
    }

    // Atomic create/replace also protects against simultaneous function instances.
    const claim = await store.setJSON(key, { expiresAt: now + SURVEY_COOLDOWN_MS },
      existing ? { onlyIfMatch: existing.etag } : { onlyIfNew: true });
    if (claim.modified) {
      return { allowed: true, key, etag: claim.etag };
    }
  }

  return { allowed: false, retryAfter: 60 };
}

export async function releaseSubmission(store, claim) {
  // Conditional replacement cannot release a newer request's reservation.
  await store.setJSON(claim.key, { expiresAt: 0 }, { onlyIfMatch: claim.etag });
}
