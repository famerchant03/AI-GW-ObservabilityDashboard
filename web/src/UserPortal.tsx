import { useState } from "react";
import { type Me, signOut } from "./auth";
import { Logo } from "./components/Logo";
import { DEFAULT_FILTERS, RANGE_PRESETS } from "./lib";
import { UsageView } from "./pages/MyUsage";

const initials = (n: string) => (n.match(/[A-Za-z0-9]+/g) ?? ["?"]).slice(0, 2).map((s) => s[0].toUpperCase()).join("");

// What a non-admin sees after sign-in: only their own usage, spend and policy limits.
export default function UserPortal({ me }: { me: Me }) {
  const [range, setRange] = useState("30d");
  const [tick, setTick] = useState(0);
  const f = { ...DEFAULT_FILTERS, range };
  const first = (me.name || "there").split(/[ ,@]/)[0];
  return (
    <div className="portal2">
      <header className="ptop">
        <div className="row"><Logo size={32} /><b>AI Gateway</b><span className="muted">My usage</span></div>
        <div className="row">
          <select value={range} onChange={(e) => setRange(e.target.value)}>
            {RANGE_PRESETS.filter(([k]) => k !== "custom" && k !== "1h").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <button className="btn" onClick={() => setTick((t) => t + 1)}>↻ Refresh</button>
          <button className="btn" onClick={() => window.print()}>⭳ PDF</button>
          <button className="btn" onClick={() => signOut()}>⎋ Sign out</button>
        </div>
      </header>
      <section className="hero">
        <i className="avatar lg">{initials(me.name)}</i>
        <div>
          <h1>Welcome back, {first} 👋</h1>
          <div className="hero-sub">{me.upn || me.name} · here is how you are using the AI gateway, what it costs, and how close you are to your limits.</div>
        </div>
      </section>
      <div className="pbody">
        <UsageView f={f} tick={tick} self />
      </div>
      <footer className="pfoot muted small">Data comes from the AI gateway logs and can lag by a few minutes. Cost is the amount reported by the gateway.</footer>
    </div>
  );
}
