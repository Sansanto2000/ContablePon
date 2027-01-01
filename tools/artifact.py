#!/usr/bin/env python3
"""Arma una versión de dist/pontecontable.html para publicar como artefacto de Claude: artifact.py <salida.html>

Ahí la página no puede pedir nada a internet ni escribir archivos. Lleva los índices del día en que se arma,
abre los archivos con el selector común y los guarda con la descarga que ofrece Claude.
"""
import json, pathlib, re, sys, urllib.request

web = pathlib.Path(__file__).resolve().parent.parent
html = (web / "dist/pontecontable.html").read_text("utf-8")


def fetch(name):
    """Baja la misma dirección que usa la app."""
    source = (web / "web/rates.js").read_text("utf-8")
    url = "".join(re.findall(r'"([^"]*)"', re.search(rf"const {name} = (.*?);\n", source, re.S)[1]))
    # ArgentinaDatos rechaza el nombre de cliente que pone Python.
    request = urllib.request.Request(url, headers={"User-Agent": "build-script/1.0"})
    with urllib.request.urlopen(request, timeout=30) as reply:
        return url, json.load(reply)


def swap(text, old, new):
    assert text.count(old) == 1, old
    return text.replace(old, new)


(official, series), (backup, months) = fetch("OFFICIAL"), fetch("BACKUP")
rates = {official: {"data": series["data"]}, backup: [m for m in months if m["fecha"] >= "2017"]}
before = f"""<script>
delete window.showSaveFilePicker;
delete window.showOpenFilePicker;
const RATES = {json.dumps(rates)};
window.fetch = async (url) => Response.json(RATES[url]);
</script>
"""
after = """<script>
window.download = async (filename, data) => {
  try {
    const downloads = await claude.use("downloads");
    if (!downloads) throw new Error();
    await downloads.save({ filename, data });
  } catch {
    if (state.view) storage.changed(); // Sigue pendiente.
    toast("No se guardó el archivo.");
  }
};
window.print = () => toast("Para imprimir, usá la app descargada.");
</script>
"""
html, removed = re.subn(r"<!-- La app solo.*?-->\n<meta http-equiv=.*?>\n", "", html, flags=re.S)
assert removed == 1
html = swap(html, "<title>PonteContable</title>\n", """<title>PonteContable</title>
<meta name="claude:search" content="App para llevar la cuenta de préstamos en pesos y dólares por persona, con ajuste mensual por inflación. Se abre un archivo propio o se empieza de cero, se cargan movimientos y se ven saldos y un gráfico.">
""")
html = swap(html, '<a class="skip"', before + '<a class="skip"')
html = swap(html, "</body>", after + "</body>")
pathlib.Path(sys.argv[1]).write_text(html, "utf-8")
