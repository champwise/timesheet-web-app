import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { google } from "googleapis";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workspaceRoot = path.resolve(__dirname, "..", "..");

dotenv.config({ path: path.join(workspaceRoot, ".env.local") });
dotenv.config({ path: path.join(workspaceRoot, ".env") });

const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI || "http://localhost:3005/oauth2callback";

if (!clientId || !clientSecret) {
  console.error(
    "Missing GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET in .env.local or .env."
  );
  process.exit(1);
}

const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
const scopes = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/spreadsheets"
];

const authUrl = oauth2Client.generateAuthUrl({
  access_type: "offline",
  prompt: "consent",
  scope: scopes
});

console.log("1) Open this URL in your browser and sign in:\n");
console.log(authUrl);
console.log("\n2) After approving access, this script will print your refresh token.");

const callbackPath = new URL(redirectUri).pathname;
const callbackPort = Number(new URL(redirectUri).port || 80);

const server = http.createServer(async (req, res) => {
  if (!req.url?.startsWith(callbackPath)) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  try {
    const url = new URL(req.url, `http://localhost:${callbackPort}`);
    const code = url.searchParams.get("code");
    if (!code) {
      throw new Error("Missing code query parameter.");
    }

    const { tokens } = await oauth2Client.getToken(code);
    const refreshToken = tokens.refresh_token;

    if (!refreshToken) {
      throw new Error(
        "No refresh token returned. Re-run and ensure prompt=consent and first-time approval."
      );
    }

    console.log("\nGOOGLE_OAUTH_REFRESH_TOKEN=");
    console.log(refreshToken);
    console.log("\nAdd this to your .env.local and keep it secret.");

    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("Success. You can return to the terminal.");
    server.close(() => process.exit(0));
  } catch (error) {
    console.error("Failed to exchange auth code:", error.message);
    res.writeHead(500, { "Content-Type": "text/plain" });
    res.end("OAuth exchange failed. Check terminal.");
    server.close(() => process.exit(1));
  }
});

server.listen(callbackPort, () => {
  console.log(`\nListening for OAuth callback on ${redirectUri}`);
});
