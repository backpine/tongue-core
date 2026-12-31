---
"@tongue-core/renderer-apple": minor
"@tongue-core/renderer": minor
"@tongue-core/sdk": minor
"@tongue-core/cli": minor
---

Add Standard and Maximum H.264 exports on Apple silicon. Set `appleH264Quality` in the SDK or `--apple-h264-quality standard` in the CLI for smaller delivery files. Maximum and omitted quality retain the previous VideoToolbox setting. The renderer requires the new Apple output protocol.
