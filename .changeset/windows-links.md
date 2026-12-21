---
"@tongue-core/sdk": patch
---

Build and import films on local Windows volumes without Developer Mode or administrator rights. The SDK uses NTFS junctions for editor types and build assets. When Windows refuses a file symlink, the SDK tries a hard link and then a copy. Reimporting a linked asset from a local file also preserves the original cached media on all platforms.
