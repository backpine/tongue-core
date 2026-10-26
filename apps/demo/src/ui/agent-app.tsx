import { now, Show, type At, type Child } from "@tongue-core/film";
import { inter } from "../assets.ts";
import { pop } from "../motion.ts";
import { Icon, icons } from "./icons.tsx";
import type { SiteCardData } from "../clients.ts";
import { app } from "./theme.ts";

// The desktop agent app: a sidebar of chats and a main column with the thread and the composer.

export function AgentApp({ children }: { readonly children?: Child }) {
  return (
    <div id="app" morph="window" style={{ width: 1560, height: 900, borderRadius: 18, background: app.bg, overflow: "hidden", display: "grid", gridTemplateColumns: "276px 1fr", boxShadow: "0 50px 120px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.07)", fontFamily: inter, color: app.text }}>
      <Sidebar />
      <div id="main" style={{ position: "relative", display: "flex", flexDirection: "column", padding: "0 0 28px" }}>
        <div style={{ height: 56, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 22px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, color: app.muted, fontSize: 15, fontWeight: 500 }}>
            New chat
            <Icon d={icons.chevron} size={16} color={app.faint} />
          </div>
          <div style={{ width: 30, height: 30, borderRadius: 15, background: "#4a4844", color: app.text, fontSize: 13, fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center" }}>MS</div>
        </div>
        {children}
      </div>
    </div>
  );
}

function Sidebar() {
  const recents = ["Ridgecraft homepage refresh", "Trattoria spring menu", "Q3 client reports", "Piccola Pizza launch", "Harbor Room reservations", "DNS for client domains"];
  return (
    <div style={{ background: app.sidebar, borderRight: `1px solid ${app.line}`, padding: "18px 14px", display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ display: "flex", gap: 8, padding: "2px 6px 18px" }}>
        <div style={{ width: 13, height: 13, borderRadius: 7, background: "#ff5f57" }} />
        <div style={{ width: 13, height: 13, borderRadius: 7, background: "#febc2e" }} />
        <div style={{ width: 13, height: 13, borderRadius: 7, background: "#28c840" }} />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 10px", borderRadius: 10, background: "#2b2a28", color: app.text, fontSize: 15, fontWeight: 500 }}>
        <div style={{ width: 24, height: 24, borderRadius: 12, background: app.accent, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Icon d={icons.plus} size={16} color="#ffffff" />
        </div>
        New chat
      </div>
      <SideItem icon={icons.chat} label="Chats" />
      <SideItem icon={icons.folder} label="Projects" />
      <div style={{ color: app.faint, fontSize: 13, fontWeight: 500, padding: "22px 10px 8px" }}>Recents</div>
      {recents.map((r) => (
        <div style={{ color: app.muted, fontSize: 14, padding: "7px 10px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r}</div>
      ))}
    </div>
  );
}

function SideItem({ icon, label }: { readonly icon: string; readonly label: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 10px", color: app.muted, fontSize: 15 }}>
      <Icon d={icon} size={18} color={app.faint} />
      {label}
    </div>
  );
}

/** A website attached to a prompt: a screenshot of it and its domain. The featured site's photo and
 *  domain carry the morph keys the next scene picks up. */
export function SiteCard({ site, small = false, featured = false }: { readonly site: SiteCardData; readonly small?: boolean; readonly featured?: boolean }) {
  const w = small ? 132 : 172;
  return (
    <div morph={`card-${site.id}`} style={{ width: w, background: small ? "#2f2e2c" : "#262624", borderRadius: 12, border: `1px solid ${app.line}`, padding: 6, display: "flex", flexDirection: "column", gap: 6 }}>
      <img morph={featured ? "hero-photo" : `photo-${site.id}`} src={site.photo} style={{ width: w - 14, height: small ? 70 : 92, borderRadius: 8, objectFit: "cover" }} />
      <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "0 3px 2px" }}>
        <div style={{ width: 9, height: 9, borderRadius: 5, background: site.tint, flexShrink: 0 }} />
        <span morph={featured ? "domain" : `domain-${site.id}`} style={{ fontSize: small ? 11 : 13, color: app.muted, whiteSpace: "nowrap" }}>{site.domain}</span>
      </div>
    </div>
  );
}

/** A spinner that turns while something is in progress, then becomes a check. */
export function Progress({ at, done, size = 18 }: { readonly at: At; readonly done: At; readonly size?: number }) {
  const t = now();
  if (t.before(done)) return <Icon d={icons.spinner} size={size} color={app.accent} style={{ rotate: t.since(at) * 14 }} />;
  return (
    <Show from={done} enter={pop}>
      <div style={{ width: size, height: size, borderRadius: size / 2, background: app.ok, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Icon d={icons.check} size={size - 4} color="#16301f" />
      </div>
    </Show>
  );
}
