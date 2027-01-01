#!/usr/bin/env python3
"""Une HTML, CSS, JS y el WASM en dist/pontecontable.html."""
import base64, pathlib

SCRIPTS = ["core.js", "dom.js", "storage.js", "rates.js", "chart.js", "dialogs.js", "app.js"]

root = pathlib.Path(__file__).resolve().parent.parent
web = root / "web"
wasm = (root / "core/target/wasm32-unknown-unknown/release/pontecontable_core.wasm").read_bytes()
js = f'"use strict";\nconst WASM = "{base64.b64encode(wasm).decode()}";\n'
js += "\n".join((web / name).read_text("utf-8") for name in SCRIPTS)
assert "</script" not in js, "el JS no puede contener </script"
html = (web / "index.html").read_text("utf-8")
html = html.replace("/*CSS*/", (web / "style.css").read_text("utf-8")).replace("/*JS*/", js)
out = root / "dist/pontecontable.html"
out.parent.mkdir(exist_ok=True)
out.write_text(html, "utf-8")
print(f"{out.relative_to(root)}: {out.stat().st_size // 1024} KB")
