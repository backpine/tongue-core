import type { Child } from "@tongue-core/film";
import { inter } from "../assets.ts";
import { Icon, icons } from "./icons.tsx";
import type { SiteCardData } from "../clients.ts";

// A browser window with a tab per site the agent built; the first tab is open.

export function Browser({ tabs, children }: { readonly tabs: ReadonlyArray<SiteCardData>; readonly children?: Child }) {
  const active = tabs[0];
  return (
    <div id="browser" morph="window" style={{ width: 1640, height: 960, borderRadius: 16, background: "#eceae5", overflow: "hidden", display: "flex", flexDirection: "column", boxShadow: "0 50px 120px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.08)", fontFamily: inter }}>
      <div style={{ height: 46, display: "flex", alignItems: "flex-end", gap: 2, padding: "0 14px", background: "#dedbd4" }}>
        <div style={{ display: "flex", gap: 8, alignSelf: "center", padding: "0 14px 0 4px" }}>
          <div style={{ width: 12, height: 12, borderRadius: 6, background: "#ff5f57" }} />
          <div style={{ width: 12, height: 12, borderRadius: 6, background: "#febc2e" }} />
          <div style={{ width: 12, height: 12, borderRadius: 6, background: "#28c840" }} />
        </div>
        {tabs.map((s, i) => (
          <div style={{ width: 210, height: 36, borderRadius: "10px 10px 0 0", background: i === 0 ? "#f6f4ef" : "transparent", display: "flex", alignItems: "center", gap: 8, padding: "0 12px", color: i === 0 ? "#2a2925" : "#76736b", fontSize: 13, fontWeight: i === 0 ? 600 : 500 }}>
            <div style={{ width: 10, height: 10, borderRadius: 3, background: s.tint, flexShrink: 0 }} />
            <div style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: 1 }}>{s.name}</div>
          </div>
        ))}
      </div>
      <div style={{ height: 50, background: "#f6f4ef", display: "flex", alignItems: "center", gap: 12, padding: "0 16px", borderBottom: "1px solid #e1ddd3" }}>
        <Icon d={icons.chevron} size={18} color="#9a968c" style={{ rotate: 90 }} />
        <Icon d={icons.chevron} size={18} color="#c4c0b6" style={{ rotate: -90 }} />
        <div id="url" style={{ flex: 1, height: 34, borderRadius: 17, background: "#ebe8e1", display: "flex", alignItems: "center", gap: 8, padding: "0 16px", color: "#3a3833", fontSize: 15 }}>
          <Icon d={icons.lock} size={15} color="#6f6b62" rule="evenodd" />
          <span morph="domain">{active?.domain ?? ""}</span>
        </div>
      </div>
      <div style={{ flex: 1, position: "relative", overflow: "hidden" }}>{children}</div>
    </div>
  );
}
