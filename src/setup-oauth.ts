#!/usr/bin/env node
/**
 * Strava OAuth setup helper.
 *
 * Usage:
 *   STRAVA_CLIENT_ID=xxx STRAVA_CLIENT_SECRET=yyy node build/setup-oauth.js
 *
 * Or just run it and follow the prompts.
 */

import { createServer } from "http";
import { createInterface } from "readline";
import { writeFileSync, readFileSync, existsSync } from "fs";
import { resolve } from "path";

const REDIRECT_PORT = 8765;
const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/callback`;
const SCOPES = "read,activity:read,activity:read_all,profile:read_all";

// ---- helpers ----------------------------------------------------------------

function prompt(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question(question, (ans) => { rl.close(); res(ans.trim()); }));
}

async function openBrowser(url: string) {
  const { execSync } = await import("child_process");
  try {
    execSync(`open "${url}"`); // macOS
  } catch {
    console.log(`\nOpen this URL in your browser:\n\n  ${url}\n`);
  }
}

async function waitForCode(): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url!, `http://localhost:${REDIRECT_PORT}`);
      const code = url.searchParams.get("code");
      const error = url.searchParams.get("error");

      if (error) {
        res.writeHead(400, { "Content-Type": "text/html" });
        res.end(`<h2>Authorization failed: ${error}</h2><p>You can close this tab.</p>`);
        server.close();
        reject(new Error(`OAuth error: ${error}`));
        return;
      }

      if (code) {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(
          `<h2 style="font-family:sans-serif;color:green">&#10003; Authorized!</h2>` +
          `<p style="font-family:sans-serif">You can close this tab and return to the terminal.</p>`
        );
        server.close();
        resolve(code);
      }
    });

    server.listen(REDIRECT_PORT, "127.0.0.1", () => {
      console.log(`\nListening for OAuth callback on port ${REDIRECT_PORT}...`);
    });

    server.on("error", reject);

    // Timeout after 5 minutes
    setTimeout(() => {
      server.close();
      reject(new Error("Timed out waiting for OAuth callback (5 min)"));
    }, 5 * 60 * 1000);
  });
}

async function exchangeCode(
  clientId: string,
  clientSecret: string,
  code: string
): Promise<{ access_token: string; refresh_token: string; athlete: { id: number; firstname: string; lastname: string } }> {
  const res = await fetch("https://www.strava.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) {
    throw new Error(`Token exchange failed: ${res.status} ${await res.text()}`);
  }
  return res.json() as Promise<{ access_token: string; refresh_token: string; athlete: { id: number; firstname: string; lastname: string } }>;
}

function writeEnv(clientId: string, clientSecret: string, refreshToken: string) {
  const envPath = resolve(process.cwd(), ".env");
  const content = `STRAVA_CLIENT_ID=${clientId}\nSTRAVA_CLIENT_SECRET=${clientSecret}\nSTRAVA_REFRESH_TOKEN=${refreshToken}\n`;

  if (existsSync(envPath)) {
    const existing = readFileSync(envPath, "utf8");
    // Update in-place if key already present, otherwise append
    const updated = (() => {
      let s = existing;
      for (const [key, val] of [
        ["STRAVA_CLIENT_ID", clientId],
        ["STRAVA_CLIENT_SECRET", clientSecret],
        ["STRAVA_REFRESH_TOKEN", refreshToken],
      ] as [string, string][]) {
        if (new RegExp(`^${key}=`, "m").test(s)) {
          s = s.replace(new RegExp(`^${key}=.*$`, "m"), `${key}=${val}`);
        } else {
          s += `${key}=${val}\n`;
        }
      }
      return s;
    })();
    writeFileSync(envPath, updated);
  } else {
    writeFileSync(envPath, content);
  }
}

// ---- main -------------------------------------------------------------------

async function main() {
  console.log("\n=== Strava MCP — OAuth Setup ===\n");
  console.log("You'll need a Strava API application. If you don't have one:");
  console.log("  https://www.strava.com/settings/api\n");
  console.log(`Set the "Authorization Callback Domain" to: localhost\n`);

  let clientId = process.env.STRAVA_CLIENT_ID ?? "";
  let clientSecret = process.env.STRAVA_CLIENT_SECRET ?? "";

  if (!clientId) clientId = await prompt("Client ID: ");
  else console.log(`Client ID: ${clientId} (from env)`);

  if (!clientSecret) clientSecret = await prompt("Client Secret: ");
  else console.log("Client Secret: (from env)");

  if (!clientId || !clientSecret) {
    console.error("\nClient ID and Client Secret are required.");
    process.exit(1);
  }

  const authUrl =
    `https://www.strava.com/oauth/authorize` +
    `?client_id=${encodeURIComponent(clientId)}` +
    `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
    `&response_type=code` +
    `&approval_prompt=auto` +
    `&scope=${encodeURIComponent(SCOPES)}`;

  console.log("\nOpening Strava authorization page in your browser...");
  await openBrowser(authUrl);

  const code = await waitForCode();
  console.log("\nAuthorization code received. Exchanging for tokens...");

  const tokens = await exchangeCode(clientId, clientSecret, code);

  console.log(
    `\nAuthenticated as: ${tokens.athlete.firstname} ${tokens.athlete.lastname} (ID: ${tokens.athlete.id})`
  );

  writeEnv(clientId, clientSecret, tokens.refresh_token);
  console.log("\n.env file written successfully.");
  console.log("\nYou're all set! Run the MCP server with:\n  npm start\n");
}

main().catch((err) => {
  console.error("\nError:", err.message);
  process.exit(1);
});
