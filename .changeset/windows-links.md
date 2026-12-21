---
"@tongue-core/sdk": patch
---

Build and import films on Windows without Developer Mode or an administrator. Directory links (a project's `.tongue/types/film`, a kept build's assets) are now NTFS junctions there, and file links fall back to a hard link, then a copy, when Windows refuses a symbolic link. Other platforms still get symbolic links.
