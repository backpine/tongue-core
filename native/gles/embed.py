"""Emit the GLES sources compiled into each Linux device library."""
import json
from pathlib import Path

for shader in sorted(Path(__file__).with_name("shaders").glob("*")):
    name = shader.name.replace(".", "_")
    print(f"static const char {name}[] = {json.dumps(shader.read_text())};")
