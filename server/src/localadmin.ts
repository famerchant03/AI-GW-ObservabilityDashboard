import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// A single break-glass admin account managed from Settings. Stored as a small JSON file (no database):
// scrypt-hashed password plus a random signing secret. On App Service it lives under /home/data, which survives redeploys.
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = process.env.DATA_DIR || (process.env.WEBSITE_SITE_NAME && fs.existsSync("/home") ? "/home/data" : path.resolve(here, "../config"));
const file = path.join(dir, "localadmin.json");
const TTL_MS = Number(process.env.LOCAL_ADMIN_SESSION_HOURS ?? 8) * 3600_000;

interface Store { enabled: boolean; username: string; salt: string; hash: string; secret: string; updatedAt: string; updatedBy: string }

function read(): Store | null {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}
function write(s: Store) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(s, null, 2) + "\n", { mode: 0o600 });
}
const hashPw = (pw: string, salt: string) => crypto.scryptSync(pw, salt, 64).toString("hex");
const safeEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

export const localAdminEnabled = () => !!read()?.enabled;

export function localAdminStatus() {
  const s = read();
  return { enabled: !!s?.enabled, username: s?.username ?? "", passwordSet: !!s?.hash, updatedAt: s?.updatedAt ?? "", updatedBy: s?.updatedBy ?? "", storedAt: file, sessionHours: TTL_MS / 3600_000 };
}

export function saveLocalAdmin(b: { enabled: boolean; username?: string; password?: string }, by: string) {
  const cur = read();
  const username = (b.username ?? cur?.username ?? "").trim();
  if (b.enabled && !/^[A-Za-z0-9._@-]{3,64}$/.test(username)) throw new Error("Username must be 3-64 characters (letters, digits, . _ @ -)");
  let { salt, hash } = cur ?? { salt: "", hash: "" };
  if (b.password) {
    if (b.password.length < 12) throw new Error("Password must be at least 12 characters");
    salt = crypto.randomBytes(16).toString("hex");
    hash = hashPw(b.password, salt);
  }
  if (b.enabled && !hash) throw new Error("Set a password before enabling the local admin");
  // Changing the password or disabling rotates the secret, which signs out every active local session.
  const rotate = !cur?.secret || !!b.password || !b.enabled || username !== cur.username;
  write({ enabled: b.enabled, username, salt, hash, secret: rotate ? crypto.randomBytes(32).toString("hex") : cur!.secret, updatedAt: new Date().toISOString(), updatedBy: by });
}

const fails = new Map<string, { n: number; until: number }>();
export function localLogin(username: string, password: string, ip: string): { token: string; expires: number; username: string } {
  const f = fails.get(ip);
  if (f && f.until > Date.now() && f.n >= 5) throw new Error("Too many failed attempts. Try again in 15 minutes.");
  const s = read();
  const ok = !!s?.enabled && safeEq(s.username.toLowerCase(), String(username).trim().toLowerCase()) && safeEq(s.hash, hashPw(String(password), s.salt));
  if (!ok) {
    fails.set(ip, { n: (f && f.until > Date.now() ? f.n : 0) + 1, until: Date.now() + 15 * 60_000 });
    throw new Error("Invalid username or password");
  }
  fails.delete(ip);
  const expires = Date.now() + TTL_MS;
  const body = Buffer.from(JSON.stringify({ u: s!.username, e: expires })).toString("base64url");
  const sig = crypto.createHmac("sha256", s!.secret).update(body).digest("base64url");
  return { token: `la1.${body}.${sig}`, expires, username: s!.username };
}

export const isLocalToken = (t: string) => t.startsWith("la1.");

export function verifyLocalToken(t: string): { username: string } {
  const s = read();
  const [, body, sig] = t.split(".");
  if (!s?.enabled || !body || !sig) throw new Error("Local admin sign-in is disabled");
  const want = crypto.createHmac("sha256", s.secret).update(body).digest("base64url");
  if (!safeEq(sig, want)) throw new Error("Invalid local session");
  const p = JSON.parse(Buffer.from(body, "base64url").toString());
  if (!(p.e > Date.now())) throw new Error("Local session expired");
  return { username: String(p.u) };
}
