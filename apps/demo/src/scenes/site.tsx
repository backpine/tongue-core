import { after, before, Camera, Pointer, scene, Shot, Show, Stage, t } from "@tongue-core/film";
import { inter } from "../assets.ts";
import { featured, lead, siteCard } from "../clients.ts";
import { siteKit } from "../kit.ts";
import { rise } from "../motion.ts";
import { Browser } from "../ui/browser.tsx";
import { BusinessSite } from "../ui/business-site.tsx";
import { Inbox } from "../ui/inbox.tsx";
import { desk } from "../ui/theme.ts";

// "Out of the box, Heysegment builds forms that send leads directly to the inbox of your client."
//
// The browser shows the homepage the agent built; the camera moves in to the estimate form, a
// visitor fills it in and sends it, and the lead lands in the owner's inbox.

export default scene({
  name: "site",
  kit: siteKit,
  props: {
    voice: t.voice(),
    /** The visitor who fills in the form. */
    lead,
    /** The other businesses, as browser tabs. */
    others: t.list(siteCard),
  },
  duration: ({ voice }) => voice.frames,
  keys: ["window", "hero-photo", "domain", "brand"],
  render: ({ voice, lead: visitor, others }, kit) => {
    const form = { fill: after(voice("forms"), 4), submit: voice("send leads") };
    return (
      <Stage style={{ background: desk, fontFamily: inter, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Camera ease="glide" drift={0.01}>
          <Shot at={0} fit="#browser" pad={36} />
          <Shot at={before(voice("Heysegment builds"), 2)} fit="#quote" pad={40} frames={36} />
          <Shot at={before(voice("inbox"), 14)} fit="#browser" pad={36} frames={30} />
        </Camera>
        <Browser tabs={[featured(kit), ...others]}>
          <BusinessSite kit={kit} form={form} lead={visitor} />
        </Browser>
        <Show from={voice("inbox")} enter={rise}>
          <Inbox kit={kit} lead={visitor} />
        </Show>
        <Pointer from={[1560, 1020]}>
          <Pointer.Move to="#submit" at={after(voice("forms"), 2)} frames={22} arc={0.14} />
          <Pointer.Click at={form.submit} />
        </Pointer>
      </Stage>
    );
  },
});
