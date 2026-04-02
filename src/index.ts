#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const STRAVA_API_BASE = "https://www.strava.com/api/v3";

// --- Token management ---

let cachedAccessToken: string | null = null;
let tokenExpiresAt = 0;

async function getAccessToken(): Promise<string> {
  if (cachedAccessToken && Date.now() < tokenExpiresAt - 60_000) {
    return cachedAccessToken;
  }

  const clientId = process.env.STRAVA_CLIENT_ID;
  const clientSecret = process.env.STRAVA_CLIENT_SECRET;
  const refreshToken = process.env.STRAVA_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      "Missing required environment variables: STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET, STRAVA_REFRESH_TOKEN"
    );
  }

  const res = await fetch("https://www.strava.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });

  if (!res.ok) {
    throw new Error(`Token refresh failed: ${res.status} ${await res.text()}`);
  }

  const data = (await res.json()) as {
    access_token: string;
    expires_at: number;
    refresh_token: string;
  };

  cachedAccessToken = data.access_token;
  tokenExpiresAt = data.expires_at * 1000;

  return cachedAccessToken;
}

// --- Strava API helper ---

async function stravaGet(path: string, params?: Record<string, string | number>): Promise<unknown> {
  const token = await getAccessToken();
  const url = new URL(`${STRAVA_API_BASE}${path}`);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, String(v));
    }
  }
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Strava API error: ${res.status} ${await res.text()}`);
  }
  return res.json();
}

// --- MCP server setup ---

const server = new McpServer({
  name: "strava-mcp",
  version: "0.1.0",
});

// Tool: get_athlete
server.tool(
  "get_athlete",
  "Get the authenticated athlete's profile",
  {},
  async () => {
    const data = await stravaGet("/athlete");
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

// Tool: get_athlete_stats
server.tool(
  "get_athlete_stats",
  "Get totals and stats for the authenticated athlete",
  { athlete_id: z.number().describe("The athlete's numeric ID") },
  async ({ athlete_id }) => {
    const data = await stravaGet(`/athletes/${athlete_id}/stats`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

// Tool: list_activities
server.tool(
  "list_activities",
  "List the authenticated athlete's activities (most recent first)",
  {
    per_page: z.number().min(1).max(200).default(30).describe("Number of activities to return (max 200)"),
    page: z.number().min(1).default(1).describe("Page number"),
    before: z.number().optional().describe("Unix timestamp — only return activities before this time"),
    after: z.number().optional().describe("Unix timestamp — only return activities after this time"),
  },
  async ({ per_page, page, before, after }) => {
    const params: Record<string, number> = { per_page, page };
    if (before !== undefined) params.before = before;
    if (after !== undefined) params.after = after;
    const data = await stravaGet("/athlete/activities", params);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

// Tool: get_activity
server.tool(
  "get_activity",
  "Get detailed information about a specific activity",
  {
    activity_id: z.number().describe("The activity's numeric ID"),
    include_all_efforts: z.boolean().default(false).describe("Include segment efforts from all athletes"),
  },
  async ({ activity_id, include_all_efforts }) => {
    const data = await stravaGet(`/activities/${activity_id}`, {
      include_all_efforts: include_all_efforts ? 1 : 0,
    });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

// Tool: get_activity_streams
server.tool(
  "get_activity_streams",
  "Get time-series data streams for an activity (e.g. heartrate, power, speed)",
  {
    activity_id: z.number().describe("The activity's numeric ID"),
    keys: z
      .array(
        z.enum([
          "time",
          "distance",
          "latlng",
          "altitude",
          "velocity_smooth",
          "heartrate",
          "cadence",
          "watts",
          "temp",
          "moving",
          "grade_smooth",
        ])
      )
      .describe("Which streams to fetch"),
  },
  async ({ activity_id, keys }) => {
    const data = await stravaGet(`/activities/${activity_id}/streams`, {
      keys: keys.join(","),
      key_by_type: 1,
    });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

// Tool: get_segment
server.tool(
  "get_segment",
  "Get details about a specific segment",
  { segment_id: z.number().describe("The segment's numeric ID") },
  async ({ segment_id }) => {
    const data = await stravaGet(`/segments/${segment_id}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

// Tool: get_segment_leaderboard
server.tool(
  "get_segment_leaderboard",
  "Get the leaderboard for a segment",
  {
    segment_id: z.number().describe("The segment's numeric ID"),
    per_page: z.number().min(1).max(200).default(10).describe("Number of entries to return"),
  },
  async ({ segment_id, per_page }) => {
    const data = await stravaGet(`/segments/${segment_id}/leaderboard`, { per_page });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

// Tool: get_starred_segments
server.tool(
  "get_starred_segments",
  "List the authenticated athlete's starred segments",
  {
    per_page: z.number().min(1).max(200).default(30).describe("Number of segments to return"),
    page: z.number().min(1).default(1).describe("Page number"),
  },
  async ({ per_page, page }) => {
    const data = await stravaGet("/segments/starred", { per_page, page });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }
);

// --- Start server ---

const transport = new StdioServerTransport();
await server.connect(transport);
