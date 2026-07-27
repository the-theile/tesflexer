/**
 * Deploy TesFlexer to Vercel production (static single-page game).
 * Uses Vercel MCP OAuth token from ~/.grok/mcp_credentials.json when
 * `vercel` CLI is not logged in. Falls back to VERCEL_TOKEN env.
 *
 * Usage: node scripts/deploy.mjs
 */
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const teamId = "team_ZRTaZFGduJ6VJn7uhka6ENlB";
const project = "tesflexer";

function getToken() {
  if (process.env.VERCEL_TOKEN) return process.env.VERCEL_TOKEN;
  const home = process.env.USERPROFILE || process.env.HOME;
  const credPath = path.join(home, ".grok", "mcp_credentials.json");
  if (!fs.existsSync(credPath)) throw new Error("No VERCEL_TOKEN and no MCP credentials");
  const creds = JSON.parse(fs.readFileSync(credPath, "utf8"));
  const tr = creds["vercel:https://mcp.vercel.com/"]?.token_response;
  if (!tr?.access_token) throw new Error("No Vercel access_token in MCP credentials");
  return tr.access_token;
}

async function upload(token, name, buf) {
  const sha = crypto.createHash("sha1").update(buf).digest("hex");
  const res = await fetch(`https://api.vercel.com/v2/files?teamId=${teamId}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/octet-stream",
      "Content-Length": String(buf.length),
      "x-vercel-digest": sha,
      "x-vercel-filename": name,
    },
    body: buf,
  });
  if (!res.ok) throw new Error(`upload ${name} failed: ${res.status} ${await res.text()}`);
  return { file: name, sha, size: buf.length };
}

async function main() {
  // Keep deploy sources in sync with source of truth
  const src = path.join(root, "tesla-paperboy.html");
  for (const dest of [
    path.join(root, "index.html"),
    path.join(root, "public", "tesflexer", "index.html"),
    path.join(root, "public", "tesla-paperboy", "index.html"),
  ]) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }

  const token = getToken();
  const files = [
    await upload(token, "index.html", fs.readFileSync(path.join(root, "index.html"))),
    await upload(token, "vercel.json", fs.readFileSync(path.join(root, "vercel.json"))),
    await upload(token, "package.json", Buffer.from(JSON.stringify({ name: "tesflexer", private: true, version: "1.0.0" }))),
  ];

  const res = await fetch(`https://api.vercel.com/v13/deployments?teamId=${teamId}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: project,
      project,
      files,
      projectSettings: { framework: null },
      target: "production",
    }),
  });
  const dep = await res.json();
  if (!res.ok) throw new Error(JSON.stringify(dep));
  console.log("Deploying", dep.id, dep.url);

  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const r2 = await fetch(`https://api.vercel.com/v13/deployments/${dep.id}?teamId=${teamId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const d = await r2.json();
    process.stdout.write(`\r${d.readyState}   `);
    if (d.readyState === "READY") {
      console.log("\nLive:");
      console.log("  https://tesflexer.vercel.app");
      console.log("  https://" + d.url);
      if (d.alias?.length) d.alias.forEach((a) => console.log("  https://" + a));
      return;
    }
    if (d.readyState === "ERROR") throw new Error("Deploy failed");
  }
  throw new Error("Timeout waiting for deployment");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
