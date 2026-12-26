import {
  getWorkOS,
  newAuthState,
  requestOrigin,
  stateCookie,
} from "../lib/auth.mjs";

export default async (req) => {
  if (req.method !== "GET") return new Response("Method not allowed.", { status: 405 });
  try {
    const state = newAuthState();
    const authorizationUrl = getWorkOS().userManagement.getAuthorizationUrl({
      provider: "authkit",
      clientId: process.env.WORKOS_CLIENT_ID,
      redirectUri: `${requestOrigin(req)}/auth/callback`,
      state,
    });
    return new Response(null, {
      status: 302,
      headers: {
        Location: authorizationUrl,
        "Set-Cookie": stateCookie(state),
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("Parent sign-in is not available yet.", { status: 503 });
  }
};

export const config = { path: "/auth/login" };
