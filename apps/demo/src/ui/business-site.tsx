import { after, now, Show, Typing, type At } from "@tongue-core/film";
import type { SiteKit } from "../kit.ts";
import { pop, rise } from "../motion.ts";
import { Icon, icons } from "./icons.tsx";

// The homepage the agent built for the kit's business: the old site's best photos in a new design,
// with an estimate form that sends leads to the owner's inbox. Everything specific to the business
// comes from the kit.

export interface Lead {
  readonly name: string;
  readonly phone: string;
}

export interface FormTimes {
  /** When the visitor starts filling the form. */
  readonly fill: At;
  /** When they press the button. */
  readonly submit: At;
}

export function BusinessSite({ kit, form, lead }: { readonly kit: SiteKit; readonly form: FormTimes; readonly lead: Lead }) {
  const { business, colors: c, fonts } = kit;
  return (
    <div style={{ position: "absolute", inset: 0, background: c.paper, display: "flex", flexDirection: "column", fontFamily: fonts.body, color: c.ink }}>
      <div style={{ height: 76, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 44px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 34, height: 34, borderRadius: 10, background: c.primary, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Icon d={icons.leaf} size={21} color={c.cream} />
          </div>
          <div style={{ fontFamily: fonts.display, fontSize: 24, fontWeight: 700, color: c.primary, letterSpacing: -0.4 }}>{business.name}</div>
        </div>
        <div style={{ display: "flex", gap: 34, fontSize: 15, fontWeight: 500, color: c.muted }}>
          {business.nav.map((item) => <div>{item}</div>)}
        </div>
        <div style={{ height: 42, borderRadius: 21, border: `1.5px solid ${c.primary}`, padding: "0 18px", display: "flex", alignItems: "center", gap: 8, color: c.primary, fontSize: 15, fontWeight: 600 }}>
          <Icon d={icons.phone} size={16} color={c.primary} />
          {business.phone}
        </div>
      </div>
      <div id="hero" style={{ position: "relative", height: 560, margin: "0 28px", borderRadius: 22, overflow: "hidden" }}>
        <img morph="hero-photo" src={kit.photos.hero} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", objectPosition: [0.5, 0.35] }} />
        <div style={{ position: "absolute", inset: 0, background: "linear-gradient(90deg, rgba(10,16,12,0.88) 0%, rgba(10,16,12,0.6) 46%, rgba(10,16,12,0.05) 100%)" }} />
        <div style={{ position: "absolute", left: 56, top: 64, width: 560, display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, color: c.accent, fontSize: 15, fontWeight: 600, letterSpacing: 0.4 }}>
            <div style={{ width: 22, height: 2, background: c.accent }} />
            {business.eyebrow}
          </div>
          <div style={{ fontFamily: fonts.display, fontSize: 60, fontWeight: 600, lineHeight: 1.05, color: "#fbf7ee", letterSpacing: -1.4 }}>{business.headline}</div>
          <div style={{ fontSize: 18, lineHeight: 1.5, color: "rgba(251,247,238,0.82)", width: 480 }}>{business.blurb}</div>
          <div style={{ display: "flex", gap: 12, paddingTop: 6 }}>
            <div style={{ height: 52, borderRadius: 26, background: c.accent, color: "#2a1f08", padding: "0 26px", display: "flex", alignItems: "center", fontSize: 16, fontWeight: 700 }}>See our work</div>
            <div style={{ height: 52, borderRadius: 26, border: "1.5px solid rgba(251,247,238,0.5)", color: "#fbf7ee", padding: "0 24px", display: "flex", alignItems: "center", fontSize: 16, fontWeight: 600 }}>{business.rating}</div>
          </div>
        </div>
        <QuoteForm kit={kit} form={form} lead={lead} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 16, padding: "22px 28px 0" }}>
        {kit.photos.gallery.map((photo) => <img src={photo} style={{ width: "100%", height: 210, borderRadius: 16, objectFit: "cover" }} />)}
      </div>
    </div>
  );
}

function QuoteForm({ kit, form, lead }: { readonly kit: SiteKit; readonly form: FormTimes; readonly lead: Lead }) {
  const t = now();
  const c = kit.colors;
  const sent = after(form.submit, 5);
  return (
    <div id="quote" style={{ position: "absolute", right: 250, top: 44, width: 430, background: c.paper, borderRadius: 18, padding: "26px 26px 24px", display: "flex", flexDirection: "column", gap: 14, boxShadow: "0 30px 60px rgba(0,0,0,0.3)" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div style={{ fontFamily: kit.fonts.display, fontSize: 27, fontWeight: 600, color: c.ink, letterSpacing: -0.4 }}>Get a free estimate</div>
        <div style={{ fontSize: 14, color: c.muted }}>We reply the same day, usually within the hour.</div>
      </div>
      <Field kit={kit} label="Name" placeholder="Your name" value={lead.name} at={form.fill} />
      <Field kit={kit} label="Phone" placeholder="(555) 555-5555" value={lead.phone} at={after(form.fill, 13)} />
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: c.muted }}>Service</div>
        <div style={{ height: 46, borderRadius: 11, background: "#ffffff", border: `1px solid ${c.line}`, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 14px", fontSize: 16 }}>
          <div style={{ display: "stack" }}>
            <Show until={after(form.fill, 24)}>
              <div style={{ color: "#a7a296" }}>Choose a service</div>
            </Show>
            <Show from={after(form.fill, 24)} enter={pop}>
              <div style={{ color: c.ink }}>{kit.business.services[0] ?? ""}</div>
            </Show>
          </div>
          <Icon d={icons.chevron} size={18} color={c.muted} />
        </div>
      </div>
      <div id="submit" morph="brand" style={{ height: 54, borderRadius: 12, background: c.primary, color: c.cream, display: "flex", alignItems: "center", justifyContent: "center", gap: 10, fontSize: 17, fontWeight: 700, marginTop: 4 }} hovered={{ background: c.deep }} pressed={{ scale: 0.95, background: c.deep }}>
        {t.before(sent) ? "Request estimate" : "Request sent"}
        {t.before(sent) ? null : <Show from={sent} enter={pop}><Icon d={icons.check} size={19} color={c.accent} /></Show>}
      </div>
      <Show from={sent} enter={rise}>
        <div style={{ fontSize: 13.5, color: c.primary, fontWeight: 600, textAlign: "center" }}>Sent to the {kit.business.name} inbox</div>
      </Show>
    </div>
  );
}

function Field({ kit, label, placeholder, value, at }: { readonly kit: SiteKit; readonly label: string; readonly placeholder: string; readonly value: string; readonly at: At }) {
  const t = now();
  const c = kit.colors;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: c.muted }}>{label}</div>
      <div style={{ height: 46, borderRadius: 11, background: "#ffffff", border: `1px solid ${t.after(at) ? c.primary : c.line}`, display: "flex", alignItems: "center", padding: "0 14px", fontSize: 16, color: c.ink }}>
        {t.before(at) ? <span style={{ color: "#a7a296" }}>{placeholder}</span> : <Typing at={at} cps={34} keys>{value}</Typing>}
      </div>
    </div>
  );
}
