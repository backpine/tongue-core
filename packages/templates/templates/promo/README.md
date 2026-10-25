# A promo

A 16:9 film of 12.5 seconds built on footage. Two tracks:

- **base**: the title card, the footage (`assets/video/aurora.mp4`, 4 s), a still
  (`assets/images/dusk.jpg`) and the end card, joined by a wipe and fades.
- **titles**, drawn over base: a lower third while the footage plays, a quote over the still.
  Their scenes have no background, so the footage shows through.

| Scene | Props |
|---|---|
| `intro` | `kicker`, `title` |
| `lower-third` | `label`, `title` |
| `caption` | `quote`, `credit` |
| `outro` | `headline`, `url` |

Swap the footage and the still in `assets.ts` (any MP4, JPEG or PNG), and the brand in
`kit/brand.ts`. The media is generated, free to use.

```bash
tongue stills . --sheet
tongue stills . --scene lower-third
tongue render .
```
