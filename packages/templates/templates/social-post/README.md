# A social post

A 9:16 film for Reels, Shorts and TikTok, about 9 seconds long.

| Scene | What it does | Props |
|---|---|---|
| `hook` | A photo drifting in, a headline landing word by word | `lines`, `highlight`, `photo` |
| `points` | A title and up to four numbered points | `title`, `points` |
| `cta` | The call to action, with a breathing button | `action`, `detail` |

- **Brand** (colours, fonts, the handle) is the kit in `kit/brand.ts`: change it there and every
  scene follows.
- **Safe areas:** nothing that must be read goes under the app's own buttons and captions
  (`SAFE` in `kit/ui.tsx`: 230 px at the top, 430 at the bottom, 150 on the right).
- **Photos** are declared in `assets.ts`; pass one to `hook` as `photo`.

```bash
tongue stills . --sheet
tongue stills . --scene points --props '{"title":"Pack these","points":["Water","Snacks","A charger"]}'
tongue render .
```
