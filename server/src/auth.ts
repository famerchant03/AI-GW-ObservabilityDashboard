import "./config";
import type express from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { isLocalToken, verifyLocalToken } from "./localadmin";

const list = (v?: string) => (v ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

export const authCfg = {
  required: (process.env.AUTH_REQUIRED ?? "false").toLowerCase() === "true",
  tenantId: process.env.AUTH_TENANT_ID ?? process.env.AZURE_TENANT_ID ?? "",
  clientId: process.env.AUTH_CLIENT_ID ?? "",
  adminOids: list(process.env.ADMIN_OIDS),
  adminGroups: list(process.env.ADMIN_GROUP_IDS),
  adminRole: (process.env.ADMIN_ROLE ?? "Observability.Admin").toLowerCase(),
  readerRole: (process.env.READER_ROLE ?? "Observability.Reader").toLowerCase(),
  readerOids: list(process.env.READER_OIDS),
  readerGroups: list(process.env.READER_GROUP_IDS),
};

export interface Caller { oid: string; name: string; upn: string; admin: boolean; reader: boolean; level: "admin" | "reader" | "user"; local?: boolean }
declare module "express-serve-static-core" { interface Request { caller?: Caller } }

const jwks = authCfg.required
  ? createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${authCfg.tenantId}/discovery/v2.0/keys`))
  : null;

async function verify(token: string): Promise<Caller> {
  const { payload } = await jwtVerify(token, jwks!, {
    issuer: `https://login.microsoftonline.com/${authCfg.tenantId}/v2.0`,
    audience: [authCfg.clientId, `api://${authCfg.clientId}`],
  });
  const oid = String(payload.oid ?? "");
  if (!oid) throw new Error("Token has no oid claim");
  const roles = ((payload.roles as string[]) ?? []).map((r) => r.toLowerCase());
  const groups = ((payload.groups as string[]) ?? []).map((g) => g.toLowerCase());
  const admin = roles.includes(authCfg.adminRole) || authCfg.adminOids.includes(oid.toLowerCase()) || groups.some((g) => authCfg.adminGroups.includes(g));
  const reader = !admin && (roles.includes(authCfg.readerRole) || authCfg.readerOids.includes(oid.toLowerCase()) || groups.some((g) => authCfg.readerGroups.includes(g)));
  return { oid, name: String(payload.name ?? payload.preferred_username ?? oid), upn: String(payload.preferred_username ?? ""), admin, reader, level: admin ? "admin" : reader ? "reader" : "user" };
}

// Resolves req.caller. With AUTH_REQUIRED=false (local dev) everyone is an admin and x-caller-id may impersonate.
export const authenticate: express.RequestHandler = async (req, res, next) => {
  const bearer = req.header("authorization");
  if (bearer?.startsWith("Bearer ") && isLocalToken(bearer.slice(7))) {
    try {
      const { username } = verifyLocalToken(bearer.slice(7));
      req.caller = { oid: `local:${username}`, name: `${username} (local admin)`, upn: username, admin: true, reader: false, level: "admin", local: true };
      return next();
    } catch (e) { res.status(401).json({ error: (e as Error).message }); return; }
  }
  if (!authCfg.required) {
    const id = req.header("x-caller-id");
    req.caller = { oid: id ?? "dev-admin", name: id ?? "Local admin (auth disabled)", upn: "", admin: true, reader: false, level: "admin" };
    return next();
  }
  const h = req.header("authorization");
  if (!h?.startsWith("Bearer ")) { res.status(401).json({ error: "Sign-in required" }); return; }
  try {
    req.caller = await verify(h.slice(7));
    next();
  } catch (e) {
    res.status(401).json({ error: `Invalid token: ${(e as Error).message}` });
  }
};

export const requireAdmin: express.RequestHandler = (req, res, next) => {
  if (!req.caller?.admin) { res.status(403).json({ error: "Admin role required" }); return; }
  next();
};

// Whole-dashboard read access: admins and readers.
export const requireViewer: express.RequestHandler = (req, res, next) => {
  if (!req.caller?.admin && !req.caller?.reader) { res.status(403).json({ error: "Reader or admin role required" }); return; }
  next();
};