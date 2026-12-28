import { PublicClientApplication } from "@azure/msal-browser";
import { useEffect, useState } from "react";
import App from "./App";
import { getToken, setTokenProvider } from "./lib";
import UserPortal from "./UserPortal";
import { Logo } from "./components/Logo";

// The CSS variables only exist once a theme is set; do it before sign-in so the login page is styled.
if (!document.documentElement.dataset.theme) document.documentElement.dataset.theme = localStorage.getItem("theme") === "light" ? "light" : "dark";

interface AuthConfig { required: boolean; tenantId: string; clientId: string; scope: string; localAdmin?: boolean }
export interface Me { oid: string; name: string; upn: string; admin: boolean; reader?: boolean; level?: string; authRequired: boolean; local?: boolean }

const LOCAL_KEY = "la_session";
let msal: PublicClientApplication | null = null;

export function signOut() {
  sessionStorage.removeItem(LOCAL_KEY);
  setTokenProvider(async () => "");
  const acct = msal?.getAllAccounts()[0];
  if (msal && acct) { msal.logoutRedirect({ account: acct, postLogoutRedirectUri: window.location.origin }); return; }
  location.hash = "";
  location.reload();
}

const readLocal = (): { token: string; expires: number } | null => {
  try {
    const s = JSON.parse(sessionStorage.getItem(LOCAL_KEY) ?? "null");
    return s && s.expires > Date.now() ? s : null;
  } catch { return null; }
};

export default function AuthGate() {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [login, setLogin] = useState<AuthConfig | null>(null);

  const finish = async () => {
    const r = await fetch("/api/me/whoami", { headers: await authHeader() });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `Sign-in check failed (${r.status})`);
    setMe(await r.json());
  };

  useEffect(() => {
    (async () => {
      const cfg: AuthConfig = await fetch("/api/auth/config").then((r) => r.json());
      if (!cfg.required) { await finish(); return; }
      const local = readLocal();
      if (local) { setTokenProvider(async () => local.token); await finish(); return; }
      msal = new PublicClientApplication({
        auth: { clientId: cfg.clientId, authority: `https://login.microsoftonline.com/${cfg.tenantId}`, redirectUri: window.location.origin },
        cache: { cacheLocation: "sessionStorage" },
      });
      await msal.initialize();
      const res = await msal.handleRedirectPromise();
      const account = res?.account ?? msal.getAllAccounts()[0];
      if (!account) { setLogin(cfg); return; }
      const m = msal;
      setTokenProvider(async () => {
        try {
          return (await m.acquireTokenSilent({ scopes: [cfg.scope], account })).accessToken;
        } catch {
          await m.acquireTokenRedirect({ scopes: [cfg.scope], account });
          return "";
        }
      });
      await finish();
    })().catch((e) => setError(e.message));
  }, []);

  const localSignIn = async (username: string, password: string) => {
    const r = await fetch("/api/auth/local-login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(b.error ?? "Sign-in failed");
    sessionStorage.setItem(LOCAL_KEY, JSON.stringify({ token: b.token, expires: b.expires }));
    setTokenProvider(async () => b.token);
    await finish();
    setLogin(null);
  };

  if (error) return <div className="authmsg"><h2>Can't sign in</h2><p>{error}</p><button className="btn" onClick={() => signOut()}>Sign out / retry</button></div>;
  if (!me && login) return <LoginPage cfg={login} onLocal={localSignIn} onMicrosoft={() => msal?.loginRedirect({ scopes: [login.scope] })} />;
  if (!me) return <div className="authmsg">Signing in…</div>;
  return me.admin || me.reader ? <App me={me} /> : <UserPortal me={me} />;
}

function LoginPage({ cfg, onLocal, onMicrosoft }: { cfg: AuthConfig; onLocal: (u: string, p: string) => Promise<void>; onMicrosoft: () => void }) {
  const [u, setU] = useState("");
  const [p, setP] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="login">
      <aside className="login-hero">
        <div className="row"><Logo size={44} /><b className="login-brand">AI Gateway Observability</b></div>
        <h1>See every token, every cost, every limit.</h1>
        <ul>
          <li><span>{"\u{1F4CA}"}</span>Live usage and spend by model, group and user</li>
          <li><span>{"\u{1F6E1}\uFE0F"}</span>Policy utilisation against your budgets and rate limits</li>
          <li><span>{"\u{1F9FE}"}</span>Chargeback and exportable reports</li>
          <li><span>{"\u{1F64B}"}</span>Self-service view for every user</li>
        </ul>
        <div className="login-foot">Powered by Azure AI Gateway &middot; Azure Monitor</div>
      </aside>
      <main className="login-card-wrap">
        <div className="login-card">
          <Logo size={40} />
          <h2>Welcome</h2>
          <p className="muted">Sign in to view your AI gateway usage.</p>
          <button className="ms-btn" onClick={onMicrosoft}>
            <svg width="20" height="20" viewBox="0 0 21 21" aria-hidden="true"><rect x="1" y="1" width="9" height="9" fill="#f25022" /><rect x="11" y="1" width="9" height="9" fill="#7fba00" /><rect x="1" y="11" width="9" height="9" fill="#00a4ef" /><rect x="11" y="11" width="9" height="9" fill="#ffb900" /></svg>
            Sign in with Microsoft
          </button>
          {(
            <>
              <div className="or"><span>or sign in with a local admin account</span></div>
              <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(""); try { await onLocal(u, p); } catch (x) { setErr((x as Error).message); } setBusy(false); }} className="login-form">
                <input className="login-input" style={{ padding: 10, borderRadius: 8, border: "1px solid var(--border)", background: "var(--panel2)", color: "var(--text)", fontSize: 14 }} placeholder="Username" autoComplete="username" value={u} onChange={(e) => setU(e.target.value)} />
                <input className="login-input" style={{ padding: 10, borderRadius: 8, border: "1px solid var(--border)", background: "var(--panel2)", color: "var(--text)", fontSize: 14 }} placeholder="Password" type="password" autoComplete="current-password" value={p} onChange={(e) => setP(e.target.value)} />
                {err && <div className="small" style={{ color: "#e5484d" }}>{err}</div>}
                {!cfg.localAdmin && <div className="muted small">Local admin is not enabled yet. An Entra admin can enable it in Settings.</div>}
                <button className="btn primary" style={{ padding: 11, fontSize: 14, fontWeight: 600 }} disabled={busy || !u || !p}>{busy ? "Signing in..." : "Sign in"}</button>
              </form>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
async function authHeader(): Promise<Record<string, string>> {
  const t = await getToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}
