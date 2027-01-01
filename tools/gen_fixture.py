#!/usr/bin/env python3
"""Genera core/tests/fixtures/planilla.xlsx: datos inventados, con los errores que el importador debe detectar.

Requiere `pip install xlsxwriter`.
"""
import datetime, pathlib
import xlsxwriter

out = pathlib.Path(__file__).resolve().parent.parent / "core/tests/fixtures/planilla.xlsx"
wb = xlsxwriter.Workbook(out)
day = wb.add_format({"num_format": "d/mm/yyyy"})
RATES = {1: 0.029, 2: 0.029, 3: 0.034, 4: 0.02, 5: 0.0}  # Abril está mal (era 2,6 %) y mayo sin cargar.


def sheet(name, rows, header="Fecha"):
    """Cada fila: fecha, cambio (o («inflación», mes, fila base)), razón y nota."""
    ws = wb.add_worksheet(name)
    ws.write_row(0, 0, [header, "Actual", "Cambio", "Razon", "Notas"])
    total, totals = 0.0, {}
    for n, (date, change, reason, note) in enumerate(rows, start=2):
        totals[n] = total
        if date:
            ws.write_datetime(n - 1, 0, datetime.datetime(*date), day)
        if n == 2:
            ws.write_number(1, 1, 0)
        else:
            ws.write_formula(n - 1, 1, f"=B{n - 1}+C{n - 1}", None, total)
        if isinstance(change, tuple):
            month, base = change
            change = totals[base] * RATES[month]
            ws.write_formula(n - 1, 2, f"=B{base}*'Inflación'!B{month + 2}", None, change)
        elif change is not None:
            ws.write_number(n - 1, 2, change)
        ws.write_string(n - 1, 3, reason)
        ws.write_string(n - 1, 4, note)
        total += change or 0
    return ws


sheet("Ana B.", [
    (None, 1000, "Base", ""),
    ((2026, 1, 10), 500, "Alimentos", "Yerba"),
    ((2026, 2, 1), (1, 4), "Inflación", "Enero"),
    ((2026, 2, 5), -200, "Saldar", ""),
    ((2026, 3, 1), (2, 4), "Inflación", "Febrero"),  # Debería usar B6.
    ((2026, 3, 2), 100, "Transferencia", "Colectivo"),
    ((2026, 4, 1), (3, 8), "Inflación", "Marzo"),
    ((2026, 3, 20), 50, "Efectivo", "Fuera de orden"),
    ((2026, 5, 1), (4, 10), "Inflación", "Abril"),
    (None, None, "", ""),
], header="Columna 1")
sheet("Ana B. (dolares)", [((2026, 1, 5), 300, "Tecnologia", "Tablet"), (None, -100, "Saldar", "")])
ws = sheet("Obra", [((2026, 5, 3), 2000, "Transferencia", "Pintura"), (None, None, "", ""), (None, None, "", "")])
ws.write_formula(3, 1, "=B2+C2", None, 2000)  # Saltea una fila.
sheet("X Carlos D. (dolares)", [((2026, 1, 2), 100, "-", "Compra"), ((2026, 2, 2), -100, "Saldar", "")])
sheet("Registro interno (dolares)", [((2026, 1, 2), 50, "Base", "")])
sheet("Sin fechas (dolares)", [(None, 10, "Base", "")])

ws = wb.add_worksheet("Inflación")
ws.write(0, 1, "Año")
ws.write_row(1, 0, ["Mes", 2026])
for i, name in enumerate("Enero Febrero Marzo Abril Mayo".split(), start=1):
    ws.write_row(i + 1, 0, [name, RATES[i]])
wb.add_worksheet("Otra cosa").write(0, 0, "Nada que importar")
wb.close()
