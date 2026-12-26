import {
  getCookiePassword,
  getWorkOS,
  isSameOrigin,
  parseCookies,
  requestOrigin,
  SESSION_COOKIE,
  sessionCookie,
} from "../lib/auth.mjs";

export default async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed.", { status: 405 });
  if (!isSameOrigin(req)) return new Response("Invalid request.", { status: 403 });
  let location = requestOrigin(req);
  const sessionData = parseCookies(req)[SESSION_COOKIE];
  if (sessionData) {
    try {
      const session = getWorkOS().userManagement.loadSealedSession({
        sessionData,
        cookiePassword: getCookiePassword(),
      });
      location = await session.getLogoutUrl({ returnTo: requestOrigin(req) });
    } catch {
      location = requestOrigin(req);
    }
  }
  return new Response(null, {
    status: 303,
    headers: {
      Location: location,
      "Set-Cookie": sessionCookie("", 0),
      "Cache-Control": "no-store",
    },
  });
};

export const config = { path: "/auth/logout" };
