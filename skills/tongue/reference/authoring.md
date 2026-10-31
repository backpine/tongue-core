# Authoring reference

Everything a scene or a film imports comes from `@tongue-core/film`. Scenes are TSX with inline
styles; there is no CSS, no DOM and no browser: Tongue lays out and draws everything itself.

## Scene

```tsx
export default scene({
  name: "pricing",                      // = the file name, scenes/pricing.tsx
  kit: brand,                           // optional: the kit it reads (see Kit)
  props: { headline: t.string({ maxLength: 32 }), plans: t.list(t.string(), { minLength: 1, maxLength: 3 }) },
  duration: ({ plans }) => 40 + plans.length * 20,   // frames: a number or a function of the props
  keys: ["headline"],                   // optional: morph keys it offers to Transition.Morph
  render: ({ headline, plans }, kit) => <Stage>…</Stage>,
});
```

### Prop schemas (`t`)

| Schema | Value | Options |
|---|---|---|
| `t.string()` | string | `{ minLength, maxLength }` |
| `t.number()` | number | `{ min, max, integer }` |
| `t.boolean()` | boolean | |
| `t.oneOf(["left", "right"])` | one of the strings | |
| `t.color()` | a colour string (`#rrggbb`, `rgba(…)`) | |
| `t.list(item)` | array | `{ minLength, maxLength }` |
| `t.optional(schema)` | value or undefined | |
| `t.object({ … })` | object | |
| `t.font()` `t.image()` `t.video()` `t.audio()` | an asset from `assets.ts` | |
| `t.at()` | a moment (frame or cue) | |
| `t.markup()` | JSX | |
| `t.voice()` | narration (a voiceover or a segment) | |
| `t.kit({ … })` | declares a kit's shape (see Kit) | |

Props are checked when the film is planned; errors give the path (`props.plans.1: expected a
string`). Doc comments on fields (`/** … */`) are kept for UIs.

## Time

Inside `render` (and components it calls), time is the clip's own, starting at 0.

| | |
|---|---|
| `now().frame` | frames since the scene started |
| `now().fps` | the film's rate |
| `now().progress(a, b, ease?)` | 0 → 1 between frames `a` and `b`, eased (default `"linear"`), clamped |
| `now().since(a)` | frames since `a` (negative before) |
| `now().before(a)` / `now().after(a)` | booleans |
| `after(cue, n)` / `before(cue, n)` | a moment n frames after/before a cue (narration) |

**Eases:** `"linear" "glide" "settle" "snap" "in" "out" "swift"`, or `bezier(x1, y1, x2, y2)`,
or a spring via `enter({ spring: { stiffness, damping } })`.

**Math:** `import { math } from "@tongue-core/film"`: `math.sin cos exp log pow sinh cosh tanh
clamp lerp unlerp radians PI`. Use these, never `Math.sin/cos/exp/pow`: they are identical in every
runtime. `Math.round/floor/ceil/min/max/abs/sqrt` are exact and fine.

## Primitives

| Element | Does | Props |
|---|---|---|
| `<Stage>` | the scene's root: the full frame, positioned | `style` |
| `<Fill color>` | a full-frame colour | `color`, `morph`, `from`, `enter` |
| `<Center>` | centres its children in the frame | `style` |
| `<Show>` | children appear at `from` and leave at `until` | `from`, `until`, `enter`, `exit`, `stagger` (frames between children), `expand` (frames to open their space), `morphFrames` |
| `<Camera>` + `<Shot>` | frames the scene: each shot says what to look at from when | Camera: `ease`, `frames`, `drift` (slow push-in per second, e.g. `0.01`). Shot: `at`, `fit="#id"` (or a list), `focus="#id"` + `zoom`, `pad`, `offset`, `frames`, `ease` |
| `<Pointer from={[x, y]}>` + `<Pointer.Move to="#id" at frames arc>` + `<Pointer.Click at>` | a mouse pointer moving to elements by id and clicking; `hovered`/`pressed` styles follow it | Pointer: `sound` (click sounds, default true) |
| `<Typing>` | types its text | `at`, `cps` (characters per second), `follow` (a narration span), `caret`, `keys` (key sounds), `morph`, `style` |
| `<Say voice={…}>` | shows words as they are spoken | `enter`, `exit`, `until`, `style` |
| `<Mask by={…}>` | shows its children only through a shape: text, a path, a gradient, anything ([Masks](#masks)) | `by`, `invert`, `style` |
| `<MotionBlur render={…}>` | real motion blur for what `render` draws ([Motion blur](#motion-blur)) | `render`, `shutter`, `samples`, `style` |

**Enter presets:** `"fade" "rise" "pop" "iris" "none"`. **Exit presets:** `"fade" "drop" "lift"
"recede" "none"`. Custom: `enter({ from: { y: 46, opacity: 0, blur: 8 }, spring: { stiffness: 300, damping: 22 } })`
or `enter({ from: { … }, frames: 12, ease: "out" })`; `exit({ to: { … }, frames, ease })` likewise.
A pose has `x y` (pixels), `scale`, `rotate` (degrees), `turn`, `tilt`, `opacity`, `blur` (pixels),
`brightness`, `iris`.

`<Show>`s nest; every `from`/`until` in a scene counts from the scene's first frame, wherever it
sits. `now().progress(a, b)` takes any frames, negative ones included (already part-way at 0).

**Elements:** `div section nav header footer main aside article button label ul li p h1 h2 h3
span em strong b`, `img` (`src={imageAsset}`), `video` (`src={videoAsset}`, `start`, `in`, `out`,
`speed`, `reverse`, `loop`, `freeze`), `svg` (`viewBox`; size it with `style={{ width, height }}`)
with `path`. Paths take every SVG command (`M L H V C S Q T A Z`, and the relative lowercase forms):

| `<path>` prop | |
|---|---|
| `d` | the path data |
| `fill` | a color or `"none"`. Default: the text color, or `"none"` when it has a `stroke` |
| `fillRule` | `"nonzero"` (default) or `"evenodd"` |
| `stroke` | draws the outline in this color |
| `strokeWidth` | in `viewBox` units (default 1) |
| `strokeCap` | `"butt"` (default), `"round"`, `"square"` |
| `strokeJoin` | `"miter"` (default), `"round"`, `"bevel"` |
| `trim` | how much of the outline to draw: `0.4` is the first 40% of its length, `[0.2, 0.6]` the stretch between. A line that draws itself is `trim={now().progress(0, 30, "glide")}`. Needs `stroke` |

Every element takes `id`, `style`, `morph` (a key for Transition.Morph), `hovered`, `pressed`, and
`corners` ([Depth](#depth-hinges-and-3d-faces)). Text is children: `{String(n)}` for numbers. `<em>`
leans when its font has an italic file.

## Styles

Lengths are pixels (numbers) or `"50%"`. The supported properties:

- **Layout:** `display` (`block`, `flex`, `grid`, `stack` (children on top of each other), `inline`, `none`),
  `position` (`relative`, `absolute`),
  `inset top right bottom left`, `width height minWidth maxWidth minHeight maxHeight aspectRatio`,
  `padding*`, `margin*`, `gap rowGap columnGap`, `flexDirection flexWrap justifyContent alignItems
  alignSelf flex flexGrow flexShrink flexBasis`, `gridTemplateColumns gridColumn placeItems`,
  `overflow`, `zIndex`. `flexWrap: "wrap"` moves an item that won't fit to a new line, for chips,
  tags and rows of cards; lines size and align as in CSS, and share a definite height equally
  (there's no `alignContent` or `wrap-reverse`)
- **Paint:** `background` (a colour, or `linear-gradient()` / `radial-gradient()` layers),
  `border borderTop…` (`"2px solid #fff"`), `borderRadius`, `boxShadow` (CSS syntax,
  comma-separated layers: `"0 12px 32px rgba(0,0,0,0.3)"`; add `inset` to cast one inside the box),
  `opacity`, `color`, `blur` (pixels), `brightness`, `saturate`, `contrast` (1 is unchanged),
  `hueRotate` (degrees), `blend` ([Blending](#blending))
- **Transform:** `x y` (pixels), `scale`, `rotate` (degrees), `turn`, `tilt`, `transformOrigin` (the
  point they pivot on, as fractions of the box: `[0, 0]` its top left, `[1, 0.5]` the middle of its
  right edge; default its center), `perspective`, `perspectiveOrigin`
  ([Depth](#depth-hinges-and-3d-faces))
- **Text:** `fontFamily` (a font asset), `fontSize fontWeight lineHeight letterSpacing textAlign
  whiteSpace textOverflow`, `fontStyle` (`"normal"`, `"italic"`), `fontAxes` (a variable font's own
  axes: `{ SOFT: 100, WONK: 0 }`; inherited until a child changes `fontFamily`), `textShadow` (`"0 2px 40px rgba(0,0,0,0.45)"`, inherited)
- **Images:** `objectFit` (`cover`, `contain`), `objectPosition` (`[0.5, 0.5]`)

Anything else is a type error, which `tongue check` doesn't report (it doesn't type-check) and
drawing ignores: run `bunx -p typescript tsc -p .` in the project to catch it. Layout is computed per frame, so animate with transforms (`x`, `y`,
`scale`, `opacity`) rather than sizes when you can, and give appearing content a fixed box.

## Masks

`<Mask by={shape}>` shows its children only where `shape` is drawn. Anything can be the shape, and only
its alpha counts: opaque shows, transparent hides, in between fades. It animates like any markup.

```tsx
// Text filled with a photo.
<Mask by={<div style={{ fontFamily: serif, fontSize: 186, fontWeight: 800, whiteSpace: "nowrap" }}>Harrow &amp; Tenon</div>}>
  <img src={teak} style={{ objectFit: "cover" }} />
</Mask>

// Letters as a window onto what is behind them: invert cuts the shape out.
<Workshop />
<Mask invert by={<div style={{ fontFamily: serif, fontSize: 400, fontWeight: 900, scale: zoom, transformOrigin: [0.45, 0.5] }}>WALNUT</div>}>
  <img src={walnut} style={{ objectFit: "cover" }} />
</Mask>

// A soft wipe: the shape is a wide gradient, sliding so its soft end sweeps across the frame.
// Its opaque part has to keep covering everything already revealed: start it far off to the left.
<Mask by={<div style={{ width: 4000, x: -4000 + 3700 * now().progress(0, 30, "glide"), background: "linear-gradient(90deg, #000 90%, transparent)" }} />}>
  <img src={kitchen} style={{ objectFit: "cover" }} />
</Mask>

// A slanted edge: the shape is a path.
<Mask by={<svg viewBox="0 0 1920 1080"><path d="M0 0H1200L1000 1080H0Z" fill="#000" /></svg>}>
  <img src={teak} style={{ objectFit: "cover" }} />
</Mask>
```

- The mask fills its parent unless `style` says otherwise (it is `position: "absolute", inset: 0` by
  default). Its other styles (`opacity`, `blend`, transforms) apply to the masked result.
- Children stack on top of each other and fill the mask, and so does the `by` shape: an `<img>` needs
  no size. Wrap several children in a `div` to lay them out.
- A blurred shape has a feathered edge. Masks nest: the result is both shapes.
- An empty `by` hides everything; with `invert`, it shows everything.
- Morph keys inside can't travel out from under the mask.

## Blending

`blend` sets how an element combines with what is under it: `"normal"` (default), `"multiply"`,
`"screen"`, `"overlay"`, `"soft-light"` or `"color-dodge"`. On a clip (`<Clip blend="overlay">`), the
whole clip combines with the tracks below it.

```tsx
<img src={photo} style={{ position: "absolute", inset: 0, objectFit: "cover" }} />
<div style={{ fontSize: 340, color: "#cdb48a", blend: "color-dodge" }}>Oiled</div>
```

An element with its own `opacity`, `blur`, `blend` or filter is a group: blending inside it only
sees what is inside it, as in CSS. Black under `color-dodge` stays black; mid grey under `soft-light`
changes nothing.

## Depth: hinges and 3D faces

`turn` and `tilt` rotate in 3D. Combine them with `transformOrigin` for a hinge:

```tsx
<div style={{ turn: swing, transformOrigin: [0, 0.5] }}>{door}</div>       // hinged on its left edge
```

Alone, each element turns as if seen by its own camera, 1800 pixels away. `perspective` on a parent
gives its **direct children** one shared camera at that distance, and `perspectiveOrigin` (fractions
of the parent, default its center) is where it looks, so they all recede to one vanishing point:

```tsx
<div style={{ position: "absolute", inset: 0, perspective: 2300 }}>
  <div style={{ position: "absolute", left: 0, width: 480, height: 1080, turn: -swing, transformOrigin: [0, 0.5] }}>{leftDoor}</div>
  <div style={{ position: "absolute", left: 480, width: 480, height: 1080, turn: swing, transformOrigin: [1, 0.5] }}>{rightDoor}</div>
</div>
```

`corners` draws an element onto any four-sided shape: its corners land on these points, top left, top
right, bottom right, bottom left, in its parent's coordinates. Project a 3D box's faces yourself and
give each one its photo, for textured 3D with no 3D engine:

```tsx
<img src={walnut} style={{ width: 400, height: 500, objectFit: "cover" }} corners={[[300, 200], [640, 240], [640, 700], [300, 780]]} />
```

Where layout put the element doesn't matter. Its own size is its resolution, so size it about as
large as it appears. `corners` replaces `turn` and `tilt`. A shape collapsed to a line draws nothing.

## Motion blur

`<MotionBlur render={…}>` draws `render` several times at moments around the frame and averages them:
fast movement smears along its path, still things stay sharp. **`render` is a function, and it reads
`now()` inside itself**, so each sample moves. A value worked out outside it was worked out once.

```tsx
<MotionBlur shutter={180} samples={8} render={() => (
  <div style={{ x: now().progress(0, 12, "swift") * 1600 }}>…</div>
)} />
```

- `shutter`: degrees of a frame it stays open; 180 (default) is half a frame, 360 a whole one.
- `samples`: moments to average, 2 to 64 (default 8). Each one draws everything inside, so cost grows
  in proportion. Keep it around what moves: fast moves need more, or the steps show.
- `now().frame` is fractional in there. Masks, blends and blur all work inside.
- `<video>`, `<Camera>` and `<Pointer>` can't go inside (each error says so). Morph keys inside are
  ignored. Sounds inside play once.

## Assets

Declare every file once in `assets.ts`, with paths relative to the project:

```ts
import { audio, font, image, video } from "@tongue-core/film";
export const inter = font("assets/fonts/Inter.woff2");          // TTF or WOFF2; variable fonts work
export const serif = font("assets/fonts/Serif.ttf", { italic: "assets/fonts/Serif-Italic.ttf" });   // fontStyle: "italic" and <em> use the second file
export const photo = image("assets/images/photo.jpg", { maxSize: 2000 });   // JPEG, PNG
export const footage = video("assets/video/clip.mp4");           // anything ffmpeg reads
export const music = audio("assets/audio/music.mp3");            // anything ffmpeg reads
```

Use them by reference: `fontFamily: inter`, `<img src={photo} />`, `<Clip video={footage} />`.
Assets are imported once (cached) on check, stills and render.

## Kit

What every scene shares. Declare the shape, then the value; the film passes it once.

```ts
// kit/brand.ts
export const brand = t.kit({
  colors: t.object({ ink: t.color(), paper: t.color(), accent: t.color() }),
  fonts: t.object({ display: t.font(), body: t.font() }),
});
export const look = brand.of({ colors: { ink: "#1d1a16", paper: "#f6efe4", accent: "#ff5a36" }, fonts: { display: fraunces, body: inter } });
```

A scene with `kit: brand` gets it typed in `render: (props, kit) => …` (`kit.colors.accent`). The
film gives it: `<Film … kit={look}>`. Swapping the kit rebrands every scene.

## Film, tracks, clips

```tsx
<Film width={1080} height={1920} fps={30} background="#17133b" kit={look}>
  <Track id="main">                                     {/* clips run one after another */}
    <Clip scene={Hook} props={{ … }} />
    <Transition.Push frames={14} direction="up" />
    <Clip scene={Points} props={{ … }} id="points" />
  </Track>
  <Track id="captions">                                 {/* later tracks draw on top */}
    <Clip from={90} duration={60}><div style={{ … }}>Inline markup</div></Clip>
  </Track>
  <Track id="music"><Clip audio={music} gain={-8} fadeOut={30} /></Track>
</Film>
```

| Clip | Props |
|---|---|
| `scene={S} props={…}` | length = the scene's duration |
| children (inline markup) | needs `duration` or `until` |
| `video={asset}` | `in`, `out` (seconds in the file), `speed`, `reverse`, `freeze`, `fit` |
| `image={asset}` | `fit` (`"cover"`, `"contain"`); needs `duration` or `until` |
| `audio={asset}` | `in`, `out`, `speed` (keeps pitch), `gain` (**decibels**, not a multiplier: `-6` halves the amplitude), `fadeIn`, `fadeOut` (frames) |
| `voice={vo}` | narration: `gain`, `fadeIn`, `fadeOut` |

Every clip: `id` (used by errors, `info` and points like `points+30`), `from` (place it at a
frame instead of after the previous clip), `duration` or `until`, `opacity` and `blend` (visual).

Rules: clips on one track don't overlap; a track is all visual or all audio; a transition sits
between two clips that meet. `Film` also takes `tail` (frames held after the last clip) and
`assets` (replaces the declared list).

## Transitions

Between two clips on a track; the incoming clip starts where the outgoing ends, and the transition
covers its first `frames`.

| | |
|---|---|
| `<Transition.Fade frames />` | crossfade |
| `<Transition.Wipe frames direction />` | `direction`: `"left" "right" "up" "down"` |
| `<Transition.Push frames direction />` | the new clip pushes the old one out |
| `<Transition.Dissolve frames noise size edge />` | the new clip appears through noise that eats the old one away. `noise`: `"cloud"` (default, soft) or `"ridged"` (veined, like a burn); `size`: the pattern's scale in pixels (default 220); `edge`: a color for the moving front, like an ember's |
| `<Transition.Morph frames ease others={{ exit, enter, stagger }} />` | elements with the same `morph` key travel between the clips (position, size, colour, radius; text by glyph); others leave and arrive with `others` |

All take `ease`.

## Narration

```ts
import { voiceover } from "@tongue-core/film";
export const vo = voiceover({ audio: narration, transcript, fps: 30 });   // transcript: { words: [{ text, start, end }] } in seconds
export const segments = { intro: vo.segment("Meet the", "every morning") };   // from these words to those
```

A scene takes a segment as a `t.voice()` prop, sizes itself with `duration: ({ voice }) =>
voice.frames + 15`, and places things at words with `voice("word")` (a cue: use it in `from`,
`at` or `after(cue, n)`). `<Clip voice={vo} />` plays the audio. The transcript comes from a
speech-to-text service with word timings; `fix` corrects misheard words. Narration builds from
film.tsx only (it has no film.json form yet).
