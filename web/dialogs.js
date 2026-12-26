// Diálogos de carga y consulta. Los cambios pasan por `run` (app.js).

const KINDS = {
  loan: { loan: "Presté", repayment: "Me devolvieron", adjust: "Ajuste", opening: "Saldo inicial" },
  own: { loan: "Ingreso", repayment: "Retiro", adjust: "Ajuste", opening: "Saldo inicial" },
};
const KIND_ICONS = { loan: "out", repayment: "in", adjust: "adjust", opening: "opening" };
const KIND_HINTS = {
  loan: "Le diste plata o pagaste algo suyo. El saldo sube.",
  repayment: "Te devolvió plata, o te dio o pagó algo a vos. El saldo baja.",
  adjust: "Corrige el saldo. Usá un importe negativo para bajarlo.",
  opening: "Lo que ya había antes de empezar a registrar.",
};
const OWN_HINTS = { ...KIND_HINTS, loan: "Sumaste plata a este fondo.", repayment: "Sacaste plata de este fondo." };
const METHODS = { cash: "Efectivo", transfer: "Transferencia" };

const formData = (form) => Object.fromEntries(new FormData(form));

/** Carga un movimiento nuevo o edita `item`. */
function moveDialog({ account, currency = "ARS", kind = "loan", item }) {
  const accounts = state.view.accounts.filter((a) => !a.archived || a.id === account);
  const kindOf = (id) => accounts.find((a) => a.id === +id)?.kind ?? "loan";
  let again = false;
  const start = item ?? { kind, currency, date: today(), note: "", category: "" };

  const amount = h("input", {
    name: "amount", inputmode: "decimal", autocomplete: "off", required: true, placeholder: "0,00", class: "amount",
    value: item ? editable(item.kind === "adjust" || item.kind === "opening" ? item.amount : Math.abs(item.amount)) : "",
  });
  const preview = h("p", { class: "hint", "aria-live": "polite" });
  const kinds = h("div", {});
  const kindHint = h("p", { class: "hint" });
  const accountSelect = h("select", { name: "account" },
    accounts.map((a) => h("option", { value: a.id, selected: a.id === account }, a.name)));

  const form = h("form", { novalidate: true, class: "form" },
    kinds, kindHint,
    h("div", { class: "row" },
      field("Importe", amount),
      choice("Moneda", "currency", [["ARS", "Pesos"], ["USD", "Dólares"]], start.currency)),
    preview,
    field("Detalle", h("input", { name: "note", maxlength: 200, value: start.note ?? "", placeholder: "Para qué fue", autocomplete: "off" })),
    h("div", { class: "row" },
      field("Fecha", h("input", { name: "date", type: "date", max: today(), required: true, value: start.date })),
      field("Cuenta", accountSelect)),
    start.approx && h("label", { class: "check" }, h("input", { type: "checkbox", name: "approx", checked: true }), "La fecha es estimada"),
    choice("Medio (opcional)", "method", [["", "Sin indicar"], ...Object.entries(METHODS)], start.method ?? ""),
    field("Categoría (opcional)", h("input", { name: "category", list: "categories", maxlength: 40, value: start.category ?? "", autocomplete: "off" })),
    h("datalist", { id: "categories" }, categoryNames().map((name) => h("option", { value: name }))),
    h("div", { class: "actions" },
      item && h("button", { type: "button", class: "danger", onclick: remove }, "Borrar"),
      h("span", { class: "grow" }),
      // No es `submit`: Enter usa el primero que encuentra, y tiene que ser «Guardar».
      !item && h("button", { type: "button", onclick: () => { again = true; form.requestSubmit(); } }, "Guardar y cargar otro"),
      h("button", { type: "submit", class: "primary" }, "Guardar")));

  function paintKinds() {
    const type = kindOf(accountSelect.value);
    const current = form.elements.kind?.value || start.kind;
    kinds.replaceChildren(choice("Qué pasó", "kind",
      Object.entries(KINDS[type]).map(([value, label]) => [value, label, KIND_ICONS[value]]), current, { hideLegend: true }));
    paintHints();
  }
  function paintHints() {
    const data = formData(form);
    kindHint.textContent = (kindOf(data.account) === "own" ? OWN_HINTS : KIND_HINTS)[data.kind];
    try {
      preview.textContent = data.amount.trim() ? money(core.ask("parse_amount", { text: data.amount }).amount, data.currency) : "";
    } catch {
      preview.textContent = ""; // El error se muestra al guardar, no mientras se escribe.
    }
  }
  function remove() {
    dialog.close();
    if (run({ do: "delete_move", id: item.id })) toast("Movimiento borrado.", { label: "Deshacer", run: undo });
  }

  form.addEventListener("input", paintHints);
  accountSelect.addEventListener("change", paintKinds);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const stay = again;
    again = false;
    const data = formData(form);
    const input = {
      date: data.date, currency: data.currency, kind: data.kind, amount: data.amount, approx: data.approx === "on",
      method: data.method || null, category: data.category, note: data.note,
    };
    try {
      clearProblems(form);
      apply(item ? { do: "update_move", id: item.id, account: +data.account, input } : { do: "add_move", account: +data.account, input });
    } catch (error) {
      return showProblem(form, error);
    }
    show(+data.account, data.currency);
    if (stay) {
      form.elements.amount.value = form.elements.note.value = "";
      paintHints();
      preview.textContent = "Guardado. Podés cargar el siguiente.";
      form.elements.amount.focus();
    } else {
      dialog.close();
      if (!item) toast("Movimiento guardado.", { label: "Deshacer", run: undo });
    }
  });

  const { dialog } = openDialog(item ? "Editar movimiento" : "Nuevo movimiento", form);
  paintKinds();
  amount.focus();
}

function accountDialog(account) {
  const kind = account?.kind ?? "loan";
  const indexed = h("input", { type: "checkbox", name: "indexed", checked: account?.indexed ?? true });
  const form = h("form", { novalidate: true, class: "form" },
    field("Nombre", h("input", { name: "name", maxlength: 60, required: true, value: account?.name ?? "", autocomplete: "off", placeholder: "Una persona o un proyecto" })),
    choice("Qué es", "kind", [["loan", "Préstamos"], ["own", "Fondo propio"]], kind),
    h("p", { class: "hint" }, "Un fondo propio, como tus ahorros, no suma en lo que te deben."),
    h("label", { class: "check" }, indexed, "Actualizar los pesos por inflación"),
    field("Nota (opcional)", h("input", { name: "note", maxlength: 200, value: account?.note ?? "", autocomplete: "off" })),
    h("div", { class: "actions" },
      account && h("button", { type: "button", class: "danger", onclick: remove }, "Borrar"),
      account && h("button", { type: "button", onclick: archive }, account.archived ? "Desarchivar" : "Archivar"),
      h("span", { class: "grow" }),
      h("button", { type: "submit", class: "primary" }, account ? "Guardar" : "Crear cuenta")));

  if (!account) {
    form.addEventListener("change", (event) => {
      if (event.target.name === "kind") indexed.checked = event.target.value === "loan";
    });
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = formData(form);
    const input = { name: data.name, kind: data.kind, note: data.note, indexed: data.indexed === "on", archived: account?.archived ?? false };
    try {
      clearProblems(form);
      const { id } = apply(account ? { do: "update_account", id: account.id, input } : { do: "add_account", input });
      dialog.close();
      show(id ?? account.id);
    } catch (error) {
      showProblem(form, error);
    }
  });
  function archive() {
    dialog.close();
    run({ do: "archive_account", id: account.id, archived: !account.archived });
    toast(account.archived ? "Cuenta desarchivada." : "Cuenta archivada: ya no suma en los totales.", { label: "Deshacer", run: undo });
  }
  async function remove() {
    dialog.close();
    const answer = await question(`¿Borrar «${account.name}»?`,
      `Se borra con ${plural(account.moves, "movimiento", "movimientos")}. Si solo querés sacarla de la vista, archivala.`,
      [["", "Cancelar"], ["yes", "Borrar", "danger"]]);
    if (answer === "yes" && run({ do: "delete_account", id: account.id })) toast("Cuenta borrada.", { label: "Deshacer", run: undo });
  }

  const { dialog } = openDialog(account ? "Editar cuenta" : "Nueva cuenta", form);
  form.elements.name.focus();
}

const SOURCES = { indec: "INDEC", backup: "ArgentinaDatos", manual: "Cargado a mano" };

function ratesDialog() {
  const now = today();
  const years = [];
  const oldest = Math.min(2017, ...state.view.accounts.flatMap((a) => a.pending).map((month) => +month.slice(0, 4)));
  for (let year = +now.slice(0, 4); year >= oldest; year--) years.push(year);
  const last = now.slice(5, 7) === "01" ? [years[1], 12] : [years[0], +now.slice(5, 7) - 1];

  const month = h("select", { name: "month" }, MONTHS.map((name, i) => h("option", { value: i + 1, selected: i + 1 === last[1] }, capital(name))));
  const year = h("select", { name: "year" }, years.map((n) => h("option", { value: n, selected: n === last[0] }, n)));
  const value = h("input", { name: "value", inputmode: "decimal", autocomplete: "off", placeholder: "2,2" });
  const list = h("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": "Índices cargados" });
  const refresh = h("button", { type: "button", onclick: async () => {
    refresh.disabled = true;
    await updateRates({ quiet: false });
    refresh.disabled = false;
    paint();
  } }, "Actualizar ahora");

  const form = h("form", { novalidate: true, class: "form" },
    h("p", {}, "El día 1 de cada mes se suma al saldo en pesos la inflación del mes anterior. Los índices se descargan solos: primero de INDEC y, si falta el último, de ArgentinaDatos."),
    list,
    h("h3", {}, "Corregir un mes"),
    h("div", { class: "row three" }, field("Mes", month), field("Año", year), field("Índice (%)", value)),
    h("p", { class: "hint" }, "Lo que cargues a mano no se reemplaza. Dejalo vacío para volver al publicado."),
    h("div", { class: "actions" }, refresh, h("span", { class: "grow" }), h("button", { type: "submit", class: "primary" }, "Guardar índice")));

  function paint() {
    const rows = Object.entries(state.view.rates).reverse();
    list.replaceChildren(rows.length
      ? h("table", {},
        h("thead", {}, h("tr", {}, ["Mes", "Índice", "Fuente"].map((text) => h("th", { scope: "col" }, text)))),
        h("tbody", {}, rows.map(([key, rate]) => h("tr", {},
          h("th", { scope: "row" }, capital(monthName(key))), h("td", { class: "num" }, percent(rate.value)), h("td", {}, SOURCES[rate.source])))))
      : h("p", { class: "empty" }, "Todavía no hay índices. Conectate a internet y tocá «Actualizar ahora»."));
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const key = `${year.value}-${month.value.padStart(2, "0")}`;
    try {
      clearProblems(form);
      apply({ do: "set_rate", month: key, value: value.value });
    } catch (error) {
      return showProblem(form, error);
    }
    if (!value.value.trim()) await updateRates();
    value.value = "";
    paint();
    toast(`Índice de ${monthName(key)} actualizado.`, { label: "Deshacer", run: undo });
  });
  paint();
  openDialog("Inflación mensual", form);
}

function categoriesDialog() {
  const list = h("div", { class: "form" });
  function paint() {
    const { categories } = state.view;
    list.replaceChildren(...(categories.length
      ? categories.map(([name, uses]) => {
        const input = h("input", { name: "name", value: name, maxlength: 40, "aria-label": `Nombre de ${name}` });
        return h("form", { class: "category", onsubmit: (event) => {
          event.preventDefault();
          run({ do: "rename_category", from: name, to: input.value });
          paint();
        } }, input, h("span", { class: "hint" }, plural(uses, "uso", "usos")), h("button", {}, "Renombrar"));
      })
      : [h("p", { class: "empty" }, "Las categorías aparecen acá cuando las usás en un movimiento.")]),
    h("p", { class: "hint" }, "Si le ponés el nombre de otra, se unen. Si la dejás vacía, se quita."));
  }
  paint();
  openDialog("Categorías", list);
}

/** Muestra qué hay en la planilla, qué errores tiene y a qué cuenta va cada hoja. */
async function importDialog(file) {
  core.readSheet(new Uint8Array(await file.arrayBuffer()));
  await updateRates();
  const { sheets, issues } = core.ask("import_preview", { today: today() });

  const rows = sheets.map((sheet) => {
    const use = h("input", { type: "checkbox", checked: true, "aria-label": `Importar ${sheet.title}` });
    const name = h("input", { value: sheet.name, maxlength: 60, "aria-label": `Cuenta para ${sheet.title}` });
    const difference = sheet.app_balance - sheet.sheet_balance;
    const row = h("tr", {},
      h("td", {}, use),
      h("th", { scope: "row" }, sheet.title, h("small", {}, plural(sheet.moves, "movimiento", "movimientos"), sheet.archived && " · archivada", sheet.kind === "own" && " · fondo propio")),
      h("td", {}, name),
      h("td", { class: "num" }, money(sheet.sheet_balance, sheet.currency)),
      h("td", { class: "num" }, money(sheet.app_balance, sheet.currency),
        Math.abs(difference) > 1 && h("small", {}, signed(difference, sheet.currency))));
    return { sheet, use, name, row };
  });

  const issueText = (issue) => [
    `${issue.sheet}${issue.cell ? ` · ${issue.cell}` : ""}`,
    issue.message + (issue.found ? ` Dice ${issue.found}${issue.expected && issue.expected !== issue.found ? `; debería decir ${issue.expected}` : ""}.` : ""),
  ].map((text) => text.replaceAll("$ ", "$\u00a0"));
  const report = () => navigator.clipboard.writeText(issues.map((issue) => `- ${issueText(issue).join(": ")}`).join("\n"))
    .then(() => toast("Informe copiado."), () => toast("No pude copiar el informe."));

  const form = h("form", { novalidate: true, class: "form" },
    h("p", {}, "La planilla no se modifica. Las hojas con el mismo nombre de cuenta se unen, así que cada persona puede tener pesos y dólares. Si la cuenta ya existe, se reemplazan sus movimientos en esa moneda."),
    h("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": "Hojas encontradas" }, h("table", { class: "import" },
      h("thead", {}, h("tr", {}, h("th", {}, h("span", { class: "sr" }, "Importar")), ["Hoja", "Cuenta"].map((t) => h("th", { scope: "col" }, t)),
        ["Saldo en la planilla", "Saldo en la app"].map((t) => h("th", { scope: "col", class: "num" }, t)))),
      h("tbody", {}, rows.map(({ row }) => row)))),
    issues.length > 0 && h("details", { open: true },
      h("summary", {}, plural(issues.length, "observación sobre la planilla", "observaciones sobre la planilla")),
      h("ul", { class: "issues" }, issues.map(issueText).map(([where, what]) => h("li", {}, h("strong", {}, where), " ", what))),
      h("button", { type: "button", onclick: report }, "Copiar informe")),
    h("div", { class: "actions" }, h("span", { class: "grow" }), h("button", { type: "submit", class: "primary" }, "Importar")));

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    clearProblems(form);
    const choices = rows.filter(({ use }) => use.checked).map(({ sheet, name }) => ({ title: sheet.title, name: name.value }));
    try {
      if (!choices.length) throw new Error("Elegí al menos una hoja.");
      core.ask("import_apply", { choices });
    } catch (error) {
      return showProblem(form, error);
    }
    dialog.close();
    changed();
    show(state.view.accounts.find((a) => a.name.toLowerCase() === choices[0].name.trim().toLowerCase()).id);
    toast("Planilla importada.", { label: "Deshacer", run: undo });
  });
  const { dialog } = openDialog("Importar planilla", form, { wide: true });
}

const SHORTCUTS = [
  ["N", "Presté"], ["D", "Me devolvieron"], ["/", "Buscar"], ["↑ ↓", "Moverse entre movimientos"], ["?", "Esta ayuda"],
  ["Ctrl Z", "Deshacer"], ["Ctrl Y", "Rehacer"], ["Ctrl S", "Guardar"],
];

function helpDialog() {
  openDialog("Cómo funciona", h("div", { class: "form" },
    h("p", {}, "Cada cuenta es una persona o un proyecto, con un saldo en pesos y otro en dólares. «Presté» sube el saldo y «Me devolvieron» lo baja. Si queda negativo, el que debe sos vos."),
    h("p", {}, "La inflación se calcula sola: el día 1 se aplica el índice del mes anterior a lo que quedaba en pesos. No hay que cargarla. Si corregís un movimiento viejo, se recalcula todo lo que sigue."),
    h("p", {}, storage.canWrite
      ? "Tus datos están en un archivo de tu computadora y cada cambio se guarda solo. Nada se sube a internet: la app solo descarga los índices de inflación."
      : "En este navegador la app no puede escribir directamente en tu archivo: usá «Guardar» para descargar una copia actualizada. En Chrome o Edge se guarda sola."),
    h("table", { class: "keys" }, h("tbody", {}, SHORTCUTS.map(([keys, text]) =>
      h("tr", {}, h("th", { scope: "row" }, keys.split(" ").map((key) => [h("kbd", {}, key), " "])), h("td", {}, text))))),
    h("label", { class: "check" }, h("input", { type: "checkbox", checked: settings.letters, onchange: (event) => settings.setLetters(event.target.checked) }),
      "Usar atajos de una sola tecla")));
}
