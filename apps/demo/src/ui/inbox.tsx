import type { SiteKit } from "../kit.ts";
import type { Lead } from "./business-site.tsx";
import { Icon, icons } from "./icons.tsx";

// The lead as it lands in the business owner's inbox.

export function Inbox({ kit, lead }: { readonly kit: SiteKit; readonly lead: Lead }) {
  const c = kit.colors;
  return (
    <div id="inbox" style={{ position: "absolute", right: 96, bottom: 84, width: 520, background: "#ffffff", borderRadius: 18, padding: "20px 22px", display: "flex", flexDirection: "column", gap: 14, boxShadow: "0 34px 80px rgba(0,0,0,0.42), 0 0 0 1px rgba(0,0,0,0.04)", fontFamily: kit.fonts.body, color: "#1d1d1b" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div style={{ width: 34, height: 34, borderRadius: 17, background: c.primary, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Icon d={icons.envelope} size={18} color={c.cream} rule="evenodd" />
        </div>
        <div style={{ flex: 1, fontSize: 14, color: "#6d6b66" }}>
          <span style={{ color: "#1d1d1b", fontWeight: 600 }}>Inbox</span> · {kit.business.email}
        </div>
        <div style={{ fontSize: 13, color: "#9a9790" }}>now</div>
      </div>
      <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: -0.2 }}>New estimate request</div>
      <div style={{ display: "grid", gridTemplateColumns: "92px 1fr", rowGap: 8, fontSize: 15 }}>
        <div style={{ color: "#8b8881" }}>Name</div>
        <div style={{ fontWeight: 600 }}>{lead.name}</div>
        <div style={{ color: "#8b8881" }}>Phone</div>
        <div>{lead.phone}</div>
        <div style={{ color: "#8b8881" }}>Service</div>
        <div>{kit.business.services[0] ?? ""}</div>
        <div style={{ color: "#8b8881" }}>From</div>
        <div style={{ color: c.primary, fontWeight: 600 }}>{kit.business.domain}</div>
      </div>
    </div>
  );
}
