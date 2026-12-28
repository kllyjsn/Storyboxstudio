import policy from "../../moderation-policy.json" with { type: "json" };

export { policy };

const blocklist = [
  ...policy.patterns.map((pattern) => new RegExp(pattern, "i")),
  ...policy.caseSensitivePatterns.map((pattern) => new RegExp(pattern)),
];

function textFields(values) {
  const fields = [];
  const pending = [...values].reverse();
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === "string") {
      fields.push(value.normalize("NFKC").replace(/\s+/g, " ").trim());
    } else if (value && typeof value === "object") {
      for (const field of Object.values(value).reverse()) pending.push(field);
    }
  }
  return fields.filter(Boolean);
}

function moderationCredentials() {
  const url = (process.env.MODERATION_URL || "").trim();
  const key = (process.env.MODERATION_API_KEY || "").trim();
  let endpoint;
  try {
    endpoint = new URL(url);
  } catch {
    return null;
  }
  if (!key || endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash || endpoint.port === "0" || /\s/.test(url)) {
    return null;
  }
  return { endpoint, key };
}

export function moderationConfigured() {
  return moderationCredentials() !== null;
}

async function runModerationProvider(text, stage) {
  const credentials = moderationCredentials();
  if (!credentials) throw new Error("Moderation service not configured.");
  const { endpoint, key } = credentials;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ text, stage }),
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Moderation service unavailable.");
  const verdict = await response.json();
  if (typeof verdict?.allowed !== "boolean") throw new Error("Invalid moderation verdict.");
  return verdict.allowed;
}

export async function moderate(stage, ...values) {
  const fields = textFields(values);
  const blocked = [{ code: "moderation_blocked", error: policy.blocked }, 422];
  if (fields.some((field) => blocklist.some((pattern) => pattern.test(field)))) return blocked;
  try {
    return await runModerationProvider([...new Set(fields)].join("\n\n"), stage) ? null : blocked;
  } catch {
    return [{ code: "moderation_unavailable", error: policy.unavailable }, 503];
  }
}
