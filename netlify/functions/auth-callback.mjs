import {
  AUTH_STATE_COOKIE,
  getCookiePassword,
  getWorkOS,
  parseCookies,
  requestOrigin,
  sessionCookie,
  stateCookie,
  validAuthState,
} from "../lib/auth.mjs";

export default async (req) => {
  if (req.method !== "GET") return new Response("Method not allowed.", { status: 405 });
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expectedState = parseCookies(req)[AUTH_STATE_COOKIE];
  if (!code || !validAuthState(expectedState, state)) {
    return new Response("This sign-in link is invalid or expired.", { status: 400 });
  }

  try {
    const result = await getWorkOS().userManagement.authenticateWithCode({
      clientId: process.env.WORKOS_CLIENT_ID,
      code,
      session: {
        sealSession: true,
        cookiePassword: getCookiePassword(),
      },
    });
    return new Response(null, {
      status: 303,
      headers: [
        ["Location", `${requestOrigin(req)}/?signed_in=1`],
        ["Set-Cookie", sessionCookie(result.sealedSession)],
        ["Set-Cookie", stateCookie("", 0)],
        ["Cache-Control", "no-store"],
      ],
    });
  } catch {
    return new Response(null, {
      status: 303,
      headers: { Location: `${requestOrigin(req)}/?sign_in_error=1` },
    });
  }
};

export const config = { path: "/auth/callback" };
