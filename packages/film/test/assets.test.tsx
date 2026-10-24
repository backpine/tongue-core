import { describe, expect, test } from "bun:test";
import { audio, Clip, collectAssets, Film, filmAssets, font, image, planFilm, Track, video } from "../src/index.ts";

// A film's asset list: what its modules declared (collected while a host loads them), its own
// <Film assets> when given, and the media its clips play.

const film = (assets?: ReadonlyArray<ReturnType<typeof font>>) => (
  <Film width={64} height={36} fps={30} assets={assets}>
    <Track>
      <Clip duration={10}>
        <div />
      </Clip>
    </Track>
  </Film>
);

describe("collectAssets", () => {
  test("collects what is declared while the load runs, and nothing else", async () => {
    font("before/Collect.ttf", { name: "collect-before" });
    const { value, assets } = await collectAssets(async () => {
      font("fonts/Collect.ttf", { name: "collect-a" });
      image("images/collect.jpg", { name: "collect-b" });
      return 42;
    });
    font("after/Collect.ttf", { name: "collect-after" });
    expect(value).toBe(42);
    expect(assets.map((a) => a.name)).toEqual(["collect-a", "collect-b"]);
  });

  test("two films may each name an asset the same, from different files", async () => {
    const a = await collectAssets(async () => font("a/Shared.ttf", { name: "collect-shared" }));
    const b = await collectAssets(async () => font("b/Shared.ttf", { name: "collect-shared" }));
    expect(filmAssets(film(), a.assets).map((x) => x.source)).toEqual(["a/Shared.ttf"]);
    expect(filmAssets(film(), b.assets).map((x) => x.source)).toEqual(["b/Shared.ttf"]);
  });

  test("the declarations are released when the load fails", async () => {
    await expect(collectAssets(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    const { assets } = await collectAssets(async () => null);
    expect(assets).toEqual([]);
  });
});

describe("a film's assets", () => {
  test("<Film assets> replaces what was declared; clip media is always added", () => {
    const own = font("own/Own.ttf", { name: "assets-own" });
    const clip = video("media/clip.mp4", { name: "assets-clip" });
    const tone = audio("media/tone.wav", { name: "assets-tone" });
    const withMedia = (
      <Film width={64} height={36} fps={30} assets={[own]}>
        <Track>
          <Clip video={clip} in={0} out={1} />
        </Track>
        <Track>
          <Clip audio={tone} from={0} out={1} />
        </Track>
      </Film>
    );
    const declared = [font("declared/Other.ttf", { name: "assets-declared" })];
    expect(filmAssets(withMedia, declared).map((a) => a.name)).toEqual(["assets-own", "assets-clip", "assets-tone"]);
    expect(planFilm(withMedia, { assets: declared, media: { duration: () => 2 } }).assets.map((a) => a.name)).toEqual(["assets-own", "assets-clip", "assets-tone"]);
  });

  test("two assets of one film can't share a name", () => {
    const declared = [font("x/One.ttf", { name: "assets-clash" }), font("y/One.ttf", { name: "assets-clash" })];
    expect(() => planFilm(film(), { assets: declared })).toThrow('Two font assets are both named "assets-clash" (x/One.ttf and y/One.ttf)');
  });
});
