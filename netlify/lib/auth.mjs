import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { WorkOS } from "@workos-inc/node";

export const SESSION_COOKIE = "storybox-session";
export const AUTH_STATE_COOKIE = "storybox-auth-state";

export function authEnabled() {
  return Boolean(process.env.WORKOS_API_KEY && process.env.WORKOS_CLIENT_ID);
}

export function getWorkOS() {
  if (!authEnabled()) throw new Error("Parent accounts are not configured.");
  return new WorkOS(process.env.WORKOS_API_KEY, {
    clientId: process.env.WORKOS_CLIENT_ID,
    issuer: `https://api.workos.com/user_management/${process.env.WORKOS_CLIENT_ID}`,
  });
}

export function getCookiePassword() {
  if (process.env.WORKOS_COOKIE_PASSWORD) return process.env.WORKOS_COOKIE_PASSWORD;
  if (!process.env.WORKOS_API_KEY) throw new Error("Parent accounts are not configured.");
  return createHash("sha256")
    .update(`storybox-session:${process.env.WORKOS_API_KEY}`)
    .digest("base64url");
}

export function parseCookies(req) {
  return Object.fromEntries(
    (req.headers.get("cookie") || "")
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const separator = part.indexOf("=");
        const key = separator === -1 ? part : part.slice(0, separator);
        const value = separator === -1 ? "" : part.slice(separator + 1);
        try {
          return [key, decodeURIComponent(value)];
        } catch {
          return [key, value];
        }
      })
  );
}

export function sessionCookie(value, maxAge = 60 * 60 * 24 * 30) {
  return `${SESSION_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export function stateCookie(value, maxAge = 600) {
  return `${AUTH_STATE_COOKIE}=${encodeURIComponent(value)}; Path=/auth/callback; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export function newAuthState() {
  return randomBytes(32).toString("base64url");
}

export function validAuthState(expected, received) {
  if (!expected || !received) return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(received);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function requestOrigin(req) {
  return new URL(req.url).origin;
}

export function isSameOrigin(req) {
  const origin = req.headers.get("origin");
  return !origin || origin === requestOrigin(req);
}

export async function authenticateRequest(req) {
  if (!authEnabled()) return { authenticated: false };
  const sessionData = parseCookies(req)[SESSION_COOKIE];
  if (!sessionData) return { authenticated: false };

  try {
    const session = getWorkOS().userManagement.loadSealedSession({
      sessionData,
      cookiePassword: getCookiePassword(),
    });
    const result = await session.authenticate();
    if (result.authenticated) return result;

    const refreshed = await session.refresh();
    if (refreshed.authenticated) return refreshed;
  } catch {
    return { authenticated: false };
  }
  return { authenticated: false };
}

export async function requireUser(req) {
  const auth = await authenticateRequest(req);
  if (!auth.authenticated) return { error: true };
  return {
    user: auth.user,
    sealedSession: auth.sealedSession,
  };
}

export function withRefreshedSession(response, auth) {
  if (!auth?.sealedSession) return response;
  const headers = new Headers(response.headers);
  headers.append("Set-Cookie", sessionCookie(auth.sealedSession));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
