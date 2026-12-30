import {
  authEnabled,
  requireUser,
  withRefreshedSession,
} from "../lib/auth.mjs";
import { getMoviePilotAccess } from "../lib/movie-pilot.mjs";
import { jsonResponse } from "../lib/storybox.mjs";
import { canReadPilotDashboard, isYouTubeFactoryAdmin } from "../lib/youtube-factory.mjs";

export default async (req) => {
  if (req.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405);
  if (!authEnabled()) return jsonResponse({ enabled: false, authenticated: false });
  const auth = await requireUser(req);
  if (auth.error) return jsonResponse({ enabled: true, authenticated: false });
  const moviePilot = await getMoviePilotAccess(auth.user);
  return withRefreshedSession(jsonResponse({
    enabled: true,
    authenticated: true,
    user: {
      id: auth.user.id,
      email: auth.user.email,
      firstName: auth.user.firstName || "",
    },
    moviePilot,
    youtubeFactoryAdmin: isYouTubeFactoryAdmin(auth.user),
    pilotMetricsAdmin: canReadPilotDashboard(auth.user),
  }), auth);
};

export const config = { path: "/api/account" };
