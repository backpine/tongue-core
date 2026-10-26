import { after, before, Camera, now, Pointer, scene, Shot, Show, Stage, t, Typing, type Child, type Cues } from "@tongue-core/film";
import { inter } from "../assets.ts";
import { featured, siteCard, type SiteCardData } from "../clients.ts";
import { siteKit } from "../kit.ts";
import { fadeOut, pop, rise } from "../motion.ts";
import { AgentApp, Progress, SiteCard } from "../ui/agent-app.tsx";
import { Icon, icons } from "../ui/icons.tsx";
import { gmailPath, googleDrivePath, heysegmentPaths, notionPath } from "../ui/logos.ts";
import { app, desk } from "../ui/theme.ts";

// "To get started with Heysegment Sites, all you have to do is install our MCP server, then go to
//  your favorite agent and say something like, use Heysegment to go analyze these five websites,
//  find the best images from each site, and then build out a beautiful, high converting homepage
//  for each business."
//
// The pointer installs the Heysegment connector as it is named; the camera moves in to the
// composer; the prompt is typed word for word with the narrator, the five sites pop in on "five
// websites", and Send is clicked as he finishes.

/** The moments the scene hangs on, all in its own frames. */
function momentsOf(voice: Cues) {
  const send = after(voice("each business").end, 1);
  return {
    send,
    openConnectors: after(voice("started"), 3),
    closeConnectors: before(voice("then go"), 6),
    connected: voice("MCP server").end,
    install: voice("install"),
    started: voice("started"),
    sayItLike: voice("say something like"),
    fiveSites: voice("five websites"),
    bestImages: voice("best images"),
    promptStarts: voice("use"),
    prompt: voice.span("use", "each business"),
  };
}
type Moments = ReturnType<typeof momentsOf>;

export default scene({
  name: "ask",
  kit: siteKit,
  props: {
    /** The narration this scene speaks. */
    voice: t.voice(),
    /** What the narrator asks the agent for (typed as it is spoken). */
    prompt: t.string(),
    /** The four other businesses in the prompt (the kit's is first). */
    others: t.list(siteCard, { maxLength: 4 }),
  },
  duration: ({ voice }) => voice.frames,
  keys: ["window", "hero-photo", "domain"],
  render: ({ voice, prompt, others }, kit) => {
    const m = momentsOf(voice);
    const sites = [featured(kit), ...others];
    return (
      <Stage style={{ background: desk, fontFamily: inter, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Camera ease="glide" drift={0.008}>
          <Shot at={0} fit="#app" pad={60} />
          <Shot at={after(m.openConnectors, 4)} fit={["#greeting", "#composer"]} pad={44} frames={32} />
          <Shot at={m.closeConnectors} fit="#app" pad={60} frames={30} />
          <Shot at={m.sayItLike} fit="#composer" pad={64} frames={40} offset={[0, -60]} />
          <Shot at={before(m.send, 2)} fit="#app" pad={60} frames={22} />
        </Camera>
        <Show from={0} enter={rise}>
          <AgentApp>
            <Thread m={m} sites={sites} prompt={prompt} />
            <ComposerArea m={m} sites={sites} prompt={prompt} />
          </AgentApp>
        </Show>
        <Pointer from={[1720, 1010]}>
          <Pointer.Move to="#plug" at={2} frames={20} />
          <Pointer.Click at={m.started} />
          <Pointer.Move to="#connect" at={before(m.install, 24)} frames={18} arc={-0.1} />
          <Pointer.Click at={m.install} />
          <Pointer.Move to="#send" at={before(m.send, 30)} frames={24} arc={0.16} />
          <Pointer.Click at={m.send} />
        </Pointer>
      </Stage>
    );
  },
});

interface Parts {
  readonly m: Moments;
  readonly sites: ReadonlyArray<SiteCardData>;
  readonly prompt: string;
}

function Thread({ m, sites, prompt }: Parts) {
  const t = now();
  // The greeting steps back while the Connectors panel is open over it, and leaves once the
  // camera moves in to the composer, so no half-cut heading sits at the top of the frame.
  const dim = (1 - 0.7 * t.progress(m.openConnectors, after(m.openConnectors, 10), "out") * (1 - t.progress(m.closeConnectors, after(m.closeConnectors, 10), "out")))
    * (1 - t.progress(m.sayItLike, after(m.sayItLike, 14), "out"));
  return (
    <div id="thread" style={{ flex: 1, position: "relative", display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 18, padding: "18px 120px 0" }}>
      <Show until={m.send} exit={fadeOut}>
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", paddingBottom: 30 }}>
          <div id="greeting" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 16, opacity: dim }}>
            <Icon d={icons.sparkle} size={44} color={app.accent} />
            <div style={{ fontSize: 42, fontWeight: 600, letterSpacing: -1, color: app.text }}>What should we build today?</div>
          </div>
        </div>
      </Show>
      <Show from={m.send} enter="fade" morphFrames={18}>
        <div style={{ width: 840, background: app.raised, borderRadius: 18, padding: "16px 18px 18px", display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", gap: 8 }}>{sites.map((s, i) => <SiteCard site={s} small featured={i === 0} />)}</div>
          <div morph="prompt" style={{ fontSize: 18, lineHeight: 1.5, color: app.text }}>{prompt}</div>
        </div>
      </Show>
      <Show from={after(m.send, 15)} enter={rise}>
        <div style={{ alignSelf: "flex-start", display: "flex", alignItems: "center", gap: 12, color: app.muted, fontSize: 17 }}>
          <Progress at={after(m.send, 15)} done={100000} />
          Studying {sites.length} websites and picking their best photos…
        </div>
      </Show>
    </div>
  );
}

function ComposerArea({ m, sites, prompt }: Parts) {
  return (
    <div style={{ position: "relative", padding: "0 120px" }}>
      <Show from={m.openConnectors} until={m.closeConnectors} enter={pop} exit={fadeOut}>
        <Connectors m={m} />
      </Show>
      <div id="composer" style={{ background: app.panel, borderRadius: 22, border: `1px solid ${app.line}`, padding: "16px 18px 14px", display: "flex", flexDirection: "column", gap: 12, boxShadow: "0 12px 34px rgba(0,0,0,0.28)" }}>
        <Show from={m.fiveSites} until={m.send} expand={14}>
          <div style={{ display: "flex", gap: 10, paddingBottom: 2 }}>
            <Show from={m.fiveSites} enter={pop} stagger={3}>
              {sites.map((s, i) => (
                <div style={{ position: "relative" }}>
                  <SiteCard site={s} featured={i === 0} />
                  <Show from={m.bestImages} enter={pop} stagger={0}>
                    <div style={{ position: "absolute", top: 10, right: 10, background: "rgba(20,20,19,0.82)", borderRadius: 8, padding: "3px 7px", display: "flex", alignItems: "center", gap: 4, color: "#f3efe6", fontSize: 12, fontWeight: 600 }}>
                      <Icon d={icons.photo} size={13} color="#f3efe6" />
                      {s.images}
                    </div>
                  </Show>
                </div>
              ))}
            </Show>
          </div>
        </Show>
        <div style={{ height: 96, position: "relative", fontSize: 21, lineHeight: 1.5, color: app.text, padding: "2px 4px" }}>
          <Show until={m.promptStarts}>
            <div style={{ position: "absolute", top: 2, left: 4, color: app.faint }}>How can I help you today?</div>
          </Show>
          <Show until={m.send}>
            <Typing morph="prompt" follow={m.prompt} caret keys>{prompt}</Typing>
          </Show>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <ToolButton icon={icons.plus} />
          <div id="plug" style={{ height: 36, borderRadius: 10, border: `1px solid ${app.line}`, padding: "0 12px", display: "flex", alignItems: "center", gap: 8, color: app.muted, fontSize: 14 }} hovered={{ background: "#3a3936" }} pressed={{ scale: 0.94 }}>
            <Icon d={icons.plug} size={17} color={app.muted} />
            Connectors
          </div>
          <div style={{ flex: 1 }} />
          <div style={{ color: app.faint, fontSize: 14, display: "flex", alignItems: "center", gap: 4 }}>
            Agent · Max
            <Icon d={icons.chevron} size={15} color={app.faint} />
          </div>
          <div id="send" style={{ width: 38, height: 38, borderRadius: 11, background: app.accent, display: "flex", alignItems: "center", justifyContent: "center" }} hovered={{ background: "#e58b6b" }} pressed={{ scale: 0.86, background: "#c4643f" }}>
            <Icon d={icons.arrowUp} size={20} color="#ffffff" />
          </div>
        </div>
      </div>
    </div>
  );
}

function ToolButton({ icon }: { readonly icon: string }) {
  return (
    <div style={{ width: 36, height: 36, borderRadius: 10, border: `1px solid ${app.line}`, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <Icon d={icon} size={18} color={app.muted} />
    </div>
  );
}

function Connectors({ m }: { readonly m: Moments }) {
  return (
    <div id="connectors" style={{ position: "absolute", left: 120, bottom: "100%", marginBottom: 14, width: 470, background: "#2c2b29", border: `1px solid ${app.line}`, borderRadius: 16, padding: "12px 10px 10px", boxShadow: "0 26px 60px rgba(0,0,0,0.5)", display: "flex", flexDirection: "column", gap: 2 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0 10px 8px" }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: app.text }}>Connectors</div>
        <div style={{ fontSize: 13, color: app.faint }}>Manage</div>
      </div>
      <ConnectorRow name="Gmail" note="Read and draft email"><Logo24 d={gmailPath} color="#ea4335" /></ConnectorRow>
      <ConnectorRow name="Google Drive" note="Search your files"><Logo24 d={googleDrivePath} color="#4285f4" /></ConnectorRow>
      <ConnectorRow name="Notion" note="Pages and databases"><Logo24 d={notionPath} color="#f2f0ea" /></ConnectorRow>
      <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 10px", borderRadius: 12, background: "#353431" }}>
        <div style={{ width: 34, height: 34, borderRadius: 9, background: "#1c1f25", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <svg viewBox="228.8 190.9 1604.3 1604.3" style={{ width: 24, height: 24 }}>
            {heysegmentPaths.map((d) => <path d={d} fill="#fcc00e" />)}
          </svg>
        </div>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 1 }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: app.text }}>Heysegment Sites</div>
          <div style={{ fontSize: 12.5, color: app.faint }}>Build and host client websites</div>
        </div>
        <div style={{ display: "stack", placeItems: "end", alignItems: "center" }}>
          <Show until={after(m.install, 3)} exit={fadeOut}>
            <div id="connect" style={{ height: 32, borderRadius: 9, background: app.text, color: "#1e1d1b", padding: "0 14px", display: "flex", alignItems: "center", fontSize: 14, fontWeight: 600 }} hovered={{ background: "#ffffff" }} pressed={{ scale: 0.92 }}>Connect</div>
          </Show>
          <Show from={after(m.install, 3)} until={m.connected} enter={pop} exit={fadeOut}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, color: app.muted, fontSize: 13 }}>
              <Progress at={m.install} done={100000} size={16} />
              Installing
            </div>
          </Show>
          <Show from={m.connected} enter={pop}>
            <div style={{ height: 30, borderRadius: 9, background: "rgba(124,196,141,0.14)", color: app.ok, padding: "0 10px", display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
              <Icon d={icons.check} size={15} color={app.ok} />
              Connected
            </div>
          </Show>
        </div>
      </div>
    </div>
  );
}

function ConnectorRow({ name, note, children }: { readonly name: string; readonly note: string; readonly children?: Child }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 10px" }}>
      <div style={{ width: 34, height: 34, borderRadius: 9, background: "#3a3936", display: "flex", alignItems: "center", justifyContent: "center" }}>{children}</div>
      <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 1 }}>
        <div style={{ fontSize: 15, fontWeight: 500, color: app.text }}>{name}</div>
        <div style={{ fontSize: 12.5, color: app.faint }}>{note}</div>
      </div>
      <div style={{ fontSize: 13, color: app.faint }}>Connected</div>
    </div>
  );
}

function Logo24({ d, color }: { readonly d: string; readonly color: string }) {
  return (
    <svg viewBox="0 0 24 24" style={{ width: 19, height: 19 }}>
      <path d={d} fill={color} />
    </svg>
  );
}
