// Estado y pantallas. Todo se vuelve a dibujar desde lo que responde el núcleo.

const state = {
  view: null,
  account: null, // id de la cuenta abierta
  currency: "ARS",
  query: "",
};

const BASE_CATEGORIES = ["Alimentos", "Insumos", "Materiales", "Ropa", "Salud", "Servicios", "Transporte"];
const categoryNames = () => [...new Set([...state.view.categories.map(([name]) => name), ...BASE_CATEGORIES])];

const settings = {
  get letters() { return localStorage.getItem("letters") !== "off"; },
  setLetters: (on) => localStorage.setItem("letters", on ? "on" : "off"),
  get theme() { return localStorage.getItem("theme") ?? "auto"; },
  setTheme(theme) {
    localStorage.setItem("theme", theme);
    document.documentElement.dataset.theme = theme;
  },
};

// ---- Cambios ----

/** Aplica un cambio y redibuja. Lanza el error del núcleo si lo rechaza. */
function apply(command) {
  const reply = core.ask("edit", { today: today(), command });
  hideToast(); // Su «Deshacer» ya no apuntaría a lo que dice.
  changed();
  return reply;
}
/** Como `apply`, pero avisa el error en pantalla. */
function run(command) {
  try {
    return apply(command);
  } catch (error) {
    toast(error.message);
    return null;
  }
}
const undo = () => run({ do: "undo" });
const redo = () => run({ do: "redo" });

function changed() {
  render();
  storage.changed();
}

function replaceBook(text) {
  core.ask("load", { text });
  render();
}

let updating;
/** Descarga índices. Si algo cambió, guarda y avisa. */
function updateRates({ quiet = true } = {}) {
  updating ??= rates.update().finally(() => { updating = null; });
  return updating.then((count) => {
    if (count && state.view) changed();
    if (!quiet) toast(count ? `${plural(count, "índice nuevo", "índices nuevos")}.` : "Ya tenés los últimos índices publicados.");
  }, (error) => { if (!quiet) toast(error.message); });
}

// ---- Navegación ----

/** Abre una cuenta. En pantallas angostas la lista y la cuenta son dos pasos: el historial del navegador los recorre. */
function show(id, currency, { replace = false } = {}) {
  const other = id !== state.account;
  if (other) state.query = "";
  state.account = id;
  const account = state.view.accounts.find((a) => a.id === id);
  if (currency) state.currency = currency;
  else if (other && account) state.currency = account.has_ars || !account.has_usd ? "ARS" : "USD";
  const hash = id == null ? "#" : `#cuenta-${id}`;
  if (location.hash !== hash && !(id == null && !location.hash)) history[replace ? "replaceState" : "pushState"](null, "", hash);
  render();
}
function showFromHash() {
  if (!state.view) return;
  const id = +location.hash.match(/^#cuenta-(\d+)$/)?.[1];
  show(state.view.accounts.some((a) => a.id === id) ? id : null);
}

// ---- Dibujo ----

const wide = matchMedia("(min-width: 900px)");

function render() {
  state.view = core.ask("view", { today: today(), account: state.account });
  let { accounts } = state.view;
  if (!accounts.some((a) => a.id === state.account)) {
    state.account = null;
    // Con lugar para las dos columnas, no tiene sentido dejar una vacía.
    if (wide.matches && accounts.length) {
      const first = accounts.find((a) => !a.archived) ?? accounts[0];
      return show(first.id, undefined, { replace: true }); // Si agregara una entrada, «Atrás» volvería siempre acá.
    }
  }
  // Una moneda sin movimientos no se muestra si la otra tiene.
  const open = currentAccount();
  if (open && open.has_ars !== open.has_usd) state.currency = open.has_ars ? "ARS" : "USD";
  $("#tools").hidden = false;
  const focused = document.activeElement;
  $("#undo").disabled = !state.view.canUndo;
  $("#redo").disabled = !state.view.canRedo;
  // Se ocultan cuando no sirven: el foco no puede quedar en un botón que ya no está.
  if (focused?.disabled) $("#menu-open").focus();
  document.body.dataset.screen = !accounts.length ? "empty" : state.account == null ? "list" : "account";
  document.title = state.account == null ? "ContablePon" : `${currentAccount().name} · ContablePon`;
  $("#side").hidden = !accounts.length;
  keepFocus(() => {
    $("#side").replaceChildren(...(accounts.length ? sidebar() : []));
    $("#main").replaceChildren(...(state.account == null ? emptyMain() : accountScreen()));
  });
}

/** Redibujar reemplaza los nodos: se devuelve el foco al equivalente. */
function keepFocus(paint) {
  const { key } = document.activeElement?.dataset ?? {};
  const scroll = $("#main").scrollTop;
  paint();
  $("#main").scrollTop = scroll;
  if (key) $(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

const currentAccount = () => state.view.accounts.find((a) => a.id === state.account);

function balanceWord(cents, kind) {
  if (kind === "own") return "Tenés";
  return cents > 0 ? "Te deben" : cents < 0 ? "Debés" : "Saldado";
}

function sidebar() {
  const { accounts, totals } = state.view;
  const active = accounts.filter((a) => !a.archived);
  const loans = active.filter((a) => a.kind === "loan");
  const own = active.filter((a) => a.kind === "own");
  const archived = accounts.filter((a) => a.archived);
  const total = (label, ars, usd) => (ars || usd) !== 0 && h("div", { class: "total" },
    h("span", {}, label), ars !== 0 && h("strong", {}, brief(ars, "ARS")), usd !== 0 && h("strong", {}, brief(usd, "USD")));

  return [
    state.account == null && !wide.matches ? h("h1", { class: "sr" }, "Cuentas") : "",
    h("section", { class: "totals", "aria-label": "Totales" },
      total("Te deben", totals.owed_ars, totals.owed_usd) || h("div", { class: "total" }, h("span", {}, "Te deben"), h("strong", {}, brief(0, "ARS"))),
      total("Debés", totals.owe_ars, totals.owe_usd)),
    h("section", {},
      h("div", { class: "side-head" }, h("h2", {}, "Cuentas"),
        h("button", { class: "icon add-account", title: "Nueva cuenta", "aria-label": "Nueva cuenta", "data-key": "add-account", onclick: () => accountDialog() }, icon("plus"))),
      loans.length > 0 && accountList(loans)),
    own.length > 0 ? accountGroup("Fondos propios", own, own.length > 1 && [totals.own_ars, totals.own_usd]) : "",
    archived.length > 0 ? h("details", { open: archived.some((a) => a.id === state.account) },
      h("summary", {}, `Archivadas (${archived.length})`), accountList(archived)) : "",
  ];
}

function accountGroup(title, list, sums) {
  const total = sums && [[sums[0], "ARS"], [sums[1], "USD"]].filter(([cents]) => cents).map(([cents, currency]) => brief(cents, currency)).join(" · ");
  return h("section", {}, h("h2", {}, title, total && h("span", {}, total)), accountList(list));
}

const accountList = (list) => h("ul", { class: "accounts" }, list.map((account) => h("li", {}, h("a", {
  href: `#cuenta-${account.id}`, "data-key": `account-${account.id}`,
  "aria-current": account.id === state.account && "page",
  onclick: (event) => { event.preventDefault(); show(account.id); $("#main").focus({ preventScroll: true }); $("#main").scrollTop = 0; },
},
h("span", { class: "name" }, account.name),
h("span", { class: "sums" },
  (account.has_ars || !account.has_usd) && h("span", {}, brief(account.ars, "ARS")),
  account.has_usd && h("span", {}, brief(account.usd, "USD")))))));

const emptyMain = () => [h("div", { class: "welcome" },
  h("h1", {}, "Creá tu primera cuenta"),
  h("p", {}, "Una cuenta es una persona o un proyecto. Después le cargás lo que prestaste y lo que te devolvieron."),
  h("div", { class: "stack" },
    h("button", { class: "primary", onclick: () => accountDialog() }, "Nueva cuenta"),
    h("button", { class: "link", onclick: actions.import }, "Importar una planilla")))];

function accountScreen() {
  const account = currentAccount();
  const ledger = state.view.detail[state.currency.toLowerCase()];
  const names = KINDS[account.kind];
  const add = (kind) => moveDialog({ account: account.id, currency: state.currency, kind });

  const tile = (currency) => {
    const cents = account[currency.toLowerCase()];
    return h("button", {
      class: "tile", role: "radio", "data-key": `tile-${currency}`, "aria-checked": String(currency === state.currency),
      tabindex: currency === state.currency ? "0" : "-1", onclick: () => show(account.id, currency),
    },
    h("span", {}, currency === "ARS" ? "Pesos" : "Dólares", " · ", balanceWord(cents, account.kind)),
    h("strong", {}, money(Math.abs(cents), currency)));
  };
  const tiles = h("div", { class: "tiles", role: "radiogroup", "aria-label": "Moneda", onkeydown: (event) => {
    if (!event.key.startsWith("Arrow")) return;
    event.preventDefault();
    const other = state.currency === "ARS" ? "USD" : "ARS";
    show(account.id, other);
    $(`[data-key="tile-${other}"]`).focus();
  } }, tile("ARS"), tile("USD"));

  // Con una sola moneda no hay nada que elegir.
  const single = () => {
    const { currency } = state;
    const cents = account[currency.toLowerCase()];
    return h("p", { class: "single", "data-key": `tile-${currency}` }, h("span", {}, balanceWord(cents, account.kind)), h("strong", {}, money(Math.abs(cents), currency)));
  };

  const stat = (label, cents) => h("div", {}, h("dt", {}, label), h("dd", {}, brief(cents, state.currency)));
  const { pending } = ledger;
  const stats = [
    ledger.added !== 0 && stat(account.kind === "own" ? "Ingresos" : "Prestado", ledger.added),
    ledger.returned !== 0 && stat(account.kind === "own" ? "Retiros" : "Devuelto", ledger.returned),
    ledger.inflation !== 0 && stat("Inflación", ledger.inflation),
  ].filter(Boolean);
  const charted = ledger.history.length > 2;

  return [
    h("div", { class: "head" },
      h("button", { class: "icon back", "aria-label": "Volver a las cuentas", onclick: () => show(null) }, icon("back")),
      h("div", { class: "grow" },
        h("h1", {}, account.name),
        h("p", { class: "tags" },
          account.archived && h("span", { class: "tag" }, "Archivada"),
          account.kind === "own" && h("span", { class: "tag" }, "Fondo propio"),
          account.kind === "loan" && !account.indexed && h("span", { class: "tag" }, "Sin inflación"),
          account.note)),
      h("button", { class: "icon", title: "Editar cuenta", "aria-label": "Editar cuenta", "data-key": "edit-account", onclick: () => accountDialog(account) }, icon("edit")),
      h("button", { class: "icon", title: "Compartir", "aria-label": "Compartir", "data-key": "share", onclick: shareDialog }, icon("share"))),
    account.has_ars && account.has_usd ? tiles : single(),
    h("div", { class: "adders" },
      h("button", { class: "primary", "data-key": "add-loan", onclick: () => add("loan") }, icon("out"), names.loan),
      h("button", { class: "secondary", "data-key": "add-repayment", onclick: () => add("repayment") }, icon("in"), names.repayment)),
    pending.length > 0 && h("p", { class: "notice" }, icon("alert"), pendingText(pending), " ",
      h("button", { class: "link", onclick: ratesDialog }, "Ver índices")),
    ledger.lines.length > 0
      ? [
        // Con un solo dato, repetiría el saldo.
        (stats.length > 1 || charted) && h("section", { class: "panel" }, h("h2", { class: "sr" }, "Resumen"),
          stats.length > 1 && h("dl", { class: "stats" }, stats),
          charted && balanceChart(ledger.history, state.currency, `Evolución del saldo de ${account.name}`)),
        movesPanel(account, ledger),
      ]
      : h("p", { class: "empty" }, `Todavía no hay movimientos en ${state.currency === "ARS" ? "pesos" : "dólares"}.`),
  ].flat().filter(Boolean);
}

function pendingText(pending) {
  const list = pending.length > 3 ? plural(pending.length, "mes", "meses") : pending.map(monthName).join(", ");
  return `Falta la inflación de ${list}. Se suma sola cuando se publique.`;
}

// ---- Movimientos ----

function movesPanel(account, ledger) {
  const names = { ...KINDS[account.kind], inflation: "Inflación" };
  const body = h("div", { class: "moves" });
  const count = h("p", { class: "sr", role: "status" });

  // Un solo buscador alcanza: encuentra también por tipo, medio, categoría y mes.
  const matches = (line) => {
    const text = [line.note, line.category, names[line.type === "inflation" ? "inflation" : line.kind], METHODS[line.method],
      dateLocal(line.date), monthName(line.date), money(Math.abs(line.amount), ledger.currency)];
    return fold(text.filter(Boolean).join(" ")).includes(fold(state.query.trim()));
  };
  function paint() {
    const filtered = Boolean(state.query.trim());
    const lines = filtered ? ledger.lines.filter(matches) : ledger.lines;
    const results = plural(lines.length, "resultado", "resultados");
    count.textContent = filtered ? results : "";
    const sum = lines.reduce((total, line) => total + line.amount, 0);
    body.replaceChildren(
      filtered && lines.length ? h("p", { class: "found" }, `${results}, suman ${signed(sum, ledger.currency)}`) : "",
      lines.length ? movesTable(lines, names, ledger.currency) : h("p", { class: "empty" }, "Nada coincide con la búsqueda."));
  }

  const searchable = ledger.lines.filter((line) => line.type === "move").length > 5;
  if (!searchable) state.query = "";
  paint();
  return h("section", { class: "panel" },
    h("div", { class: "panel-head" }, h("h2", {}, "Movimientos"),
      searchable && h("input", { type: "search", id: "search", "data-key": "search", placeholder: "Buscar", "aria-label": "Buscar por detalle, tipo, medio, categoría, mes o importe", value: state.query,
        oninput: (event) => { state.query = event.target.value; paint(); } })),
    count, body);
}

function movesTable(lines, names, currency) {
  const groups = Map.groupBy([...lines].reverse(), (line) => line.date.slice(0, 7));
  return h("table", {},
    h("thead", {}, h("tr", {}, ["Día", "Detalle"].map((text) => h("th", { scope: "col" }, text)),
      ["Importe", "Saldo"].map((text) => h("th", { scope: "col", class: "num" }, text)))),
    [...groups].map(([month, list]) => {
      const title = capital(monthName(month));
      // Un mes en el que solo hubo inflación ocupa un renglón.
      if (list.length === 1 && list[0].type === "inflation") {
        return h("tbody", {}, h("tr", { class: "month quiet" },
          h("th", { colspan: 2, scope: "row" }, title, h("small", {}, inflationText(list[0]))), amounts(list[0], currency)));
      }
      return h("tbody", {},
        h("tr", { class: "month" }, h("th", { colspan: 4, scope: "rowgroup" }, title)),
        list.map((line) => (line.type === "inflation" ? inflationRow(line, currency) : moveRow(line, names, currency))));
    }));
}

const amounts = (line, currency) => [
  h("td", { class: "num amount" }, signed(line.amount, currency)),
  h("td", { class: "num balance" }, money(line.balance, currency)),
];
const dayCell = (line) => h("td", { class: "date" }, h("time", { datetime: line.date }, String(+line.date.slice(8))),
  line.approx && h("abbr", { title: "Fecha estimada" }, "≈"));
const inflationText = (line) =>
  `Inflación de ${MONTHS[+line.month.slice(5) - 1]}, ${percent(line.rate)}${line.source === "manual" ? ", cargada a mano" : ""}`;

const inflationRow = (line, currency) =>
  h("tr", { class: "line inflation" }, dayCell(line), h("td", {}, inflationText(line)), amounts(line, currency));

function moveRow(line, names, currency) {
  const kind = names[line.kind];
  const title = line.note || line.category || kind;
  // El tipo ya lo dicen la flecha y el signo.
  const extra = [METHODS[line.method], title !== line.category && line.category].filter(Boolean).join(" · ");
  return h("tr", { class: `line ${line.kind}` },
    dayCell(line),
    h("td", {}, h("div", {}, h("span", { class: "glyph", title: kind }, icon(KIND_ICONS[line.kind])),
      h("span", { class: "what" },
        h("button", { class: "open", "data-key": `move-${line.id}`, onclick: () => moveDialog({ account: state.account, item: line }) },
          title, h("span", { class: "sr" }, title === kind ? ", editar" : `, ${kind}, editar`)),
        extra && h("small", {}, extra)))),
    amounts(line, currency));
}

function shareDialog() {
  const { text } = core.ask("share", { today: today(), account: state.account });
  const copy = () => navigator.clipboard.writeText(text).then(() => { dialog.close(); toast("Resumen copiado."); }, () => { $("pre", dialog).focus(); toast("No pude copiar. Seleccioná el texto a mano."); });
  const { dialog } = openDialog("Compartir resumen", h("div", { class: "form" },
    h("pre", { tabindex: "0", "aria-label": "Resumen" }, text),
    h("div", { class: "actions" },
      h("button", { onclick: () => exportCsv(state.account) }, "Exportar CSV"),
      h("button", { onclick: () => { dialog.close(); window.print(); } }, "Imprimir o PDF"),
      h("span", { class: "grow" }),
      h("button", { class: "primary", onclick: copy }, "Copiar texto"))));
}

function exportCsv(account = null) {
  const name = account ? currentAccount().name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") : "contablepon";
  download(`${name}-${today()}.csv`, core.ask("csv", { today: today(), account }).text, "text/csv");
}

// ---- Archivo y menú ----

/** Ejecuta algo que puede fallar o cancelarse desde el cuadro de archivos. */
async function attempt(task) {
  try {
    await task();
  } catch (error) {
    if (error.name !== "AbortError") toast(error.message);
  }
}

async function begin(text) {
  await storage.settle();
  if (text) core.ask("load", { text });
  else core.ask("new");
  Object.assign(state, { account: null, currency: "ARS" });
  render();
  await storage.fresh();
  updateRates();
}

/** Pregunta solo si hay datos que no están en ningún archivo. */
async function canDiscard() {
  if (!storage.unsaved || (state.view && !state.view.accounts.length)) return true;
  return await question("Hay datos sin guardar", "Lo que cargaste está solo en este navegador. Si seguís, se pierde.",
    [["", "Cancelar"], ["yes", "Descartar y seguir", "danger"]]) === "yes";
}

const actions = {
  save: () => attempt(() => storage.save()),
  open: () => attempt(async () => {
    if (await canDiscard()) await storage.open();
    if (state.view) updateRates();
  }),
  new: () => attempt(async () => {
    if (!await canDiscard()) return;
    await begin();
    accountDialog();
  }),
  import: () => attempt(async () => {
    const file = await pickFile(".xlsx");
    if (!file) return;
    if (!state.view) {
      if (!await canDiscard()) return;
      await begin();
    }
    await importDialog(file);
  }),
  csv: () => exportCsv(),
  rates: ratesDialog,
  categories: categoriesDialog,
  help: helpDialog,
};

function paintSaveState({ state: status, name, linked }) {
  const box = $("#save-state");
  const button = (label, onclick = actions.save) => h("button", { class: "link", onclick }, label);
  const texts = {
    saving: ["Guardando…"],
    saved: linked ? [`Guardado en ${name}`] : name ? [`Descargado: ${name}`] : [],
    dirty: storage.canWrite && !linked
      ? [h("span", { class: "warn optional" }, "Solo en este navegador. "), button(["Guardar", h("span", { class: "optional" }, " en un archivo")])]
      : [h("span", { class: "warn" }, "Cambios sin guardar."), " ", button("Guardar")],
    failed: [h("span", { class: "warn" }, `No pude guardar en ${name}.`), " ", button("Reintentar", () => attempt(() => storage.retry()))],
  };
  box.replaceChildren(...texts[status]);
}

function welcome(found) {
  const stack = [];
  const main = (label, task) => stack.push(h("button", { class: "primary", onclick: () => attempt(task) }, label));
  if (found.kind === "permission") {
    main(`Seguir con ${found.name}`, async () => {
      const next = await storage.resume();
      if (next.kind === "failed") welcome(next);
      else updateRates();
    });
  }
  if (found.kind === "failed" && found.draft) {
    main("Recuperar la última copia", async () => { await storage.recover(); updateRates(); });
  }
  const first = !stack.length;
  stack.push(
    h("button", { class: first && "primary", onclick: actions.new }, "Empezar de cero"),
    h("button", { onclick: actions.open }, "Abrir mi archivo"));
  const others = first && h("p", { class: "others" },
    h("button", { class: "link", onclick: actions.import }, "Importar una planilla"),
    h("button", { class: "link", onclick: () => attempt(async () => { if (await canDiscard()) await begin(sampleBook()); }) }, "Ver un ejemplo"));
  $("#main").replaceChildren(h("div", { class: "welcome" },
    h("h1", {}, first ? "Llevá la cuenta de lo que prestás" : "Hola de nuevo"),
    found.kind === "failed"
      ? h("p", { class: "notice" }, icon("alert"), `No pude abrir ${found.name}. ${found.message}`)
      : h("p", {}, "Pesos y dólares por persona, con la inflación al día. Tus datos quedan en un archivo de tu computadora."),
    h("div", { class: "stack" }, stack), others));
}

/** Datos inventados, relativos a la fecha de hoy. */
function sampleBook() {
  const day = (back, date) => {
    const now = new Date();
    const month = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const last = back ? 28 : now.getDate();
    return `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-${String(Math.min(date, last)).padStart(2, "0")}`;
  };
  let id = 0;
  const move = (back, date, kind, pesos, note, category = "", method = null, currency = "ARS") =>
    ({ id: ++id, date: day(back, date), currency, kind, amount: Math.round(pesos * 100), note, category, method });
  return JSON.stringify({ app: "ContablePon", version: 1, accounts: [
    { id: 1, name: "Lucía", kind: "loan", indexed: true, moves: [
      move(9, 4, "opening", 180000, ""), move(8, 12, "loan", 65000, "Supermercado", "Alimentos", "transfer"),
      move(7, 20, "repayment", -40000, "", "", "cash"), move(5, 3, "loan", 120000, "Arreglo del auto", "Servicios", "transfer"),
      move(3, 15, "loan", 32500, "Zapatillas", "Ropa", "transfer"), move(2, 9, "repayment", -90000, "Primera parte", "", "transfer"),
      move(0, 2, "loan", 18900, "Farmacia", "Salud", "cash"),
      move(6, 10, "loan", 300, "Pasaje", "Transporte", "cash", "USD"), move(1, 10, "repayment", -100, "", "", "cash", "USD")] },
    { id: 2, name: "Obra del patio", kind: "loan", indexed: true, moves: [
      move(4, 5, "loan", 850000, "Anticipo albañil", "Servicios", "transfer"), move(4, 18, "loan", 410000, "Cemento y arena", "Materiales", "transfer"),
      move(2, 22, "loan", 275000, "Pintura", "Materiales", "cash"), move(1, 6, "adjust", -4200, "Vuelto")] },
    { id: 3, name: "Bruno", kind: "loan", indexed: false, moves: [move(1, 14, "repayment", -25000, "Me pagó la cena", "Alimentos", "transfer")] },
    { id: 4, name: "Ahorros", kind: "own", indexed: false, moves: [
      move(6, 1, "opening", 1200, "", "", null, "USD"), move(3, 8, "loan", 200, "Compra", "", "cash", "USD")] },
  ] });
}

// ---- Teclado ----

document.addEventListener("keydown", (event) => {
  const typing = event.target.closest?.("input, select, textarea");
  const modal = $("dialog[open]");
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    const key = event.key.toLowerCase();
    if (key === "s" && state.view) { event.preventDefault(); actions.save(); }
    if (typing || modal || !state.view) return;
    if (key === "z") { event.preventDefault(); (event.shiftKey ? redo : undo)(); }
    if (key === "y") { event.preventDefault(); redo(); }
    return;
  }
  if (typing || modal || event.altKey || !state.view) return;
  if (event.target.matches?.(".open") && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
    event.preventDefault();
    const all = [...document.querySelectorAll(".moves .open")];
    all[all.indexOf(event.target) + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
    return;
  }
  if (!settings.letters) return;
  const add = (kind) => state.account != null && moveDialog({ account: state.account, currency: state.currency, kind });
  const task = { n: () => add("loan"), d: () => add("repayment"), "/": () => $("#search")?.focus(), "?": helpDialog }[event.key.toLowerCase()];
  if (task) { event.preventDefault(); task(); }
});

// ---- Arranque ----

async function start() {
  settings.setTheme(settings.theme);
  $("#theme").value = settings.theme;
  $("#theme").addEventListener("change", (event) => settings.setTheme(event.target.value));
  for (const [id, name] of [["undo", "undo"], ["redo", "redo"], ["menu-open", "menu"]]) $(`#${id}`).append(icon(name));
  // Sin cambiar el hash, que es el que indica la cuenta abierta.
  $(".skip").addEventListener("click", (event) => { event.preventDefault(); $("#main").focus(); });
  $("#undo").addEventListener("click", undo);
  $("#redo").addEventListener("click", redo);
  $("#menu").addEventListener("click", (event) => {
    const button = event.target.closest("[data-menu]");
    if (!button) return;
    $("#menu").hidePopover();
    if (button.dataset.menu === "save") attempt(() => storage.save({ pick: true }));
    else actions[button.dataset.menu]();
  });
  if (!storage.canWrite) $("[data-menu=save]").firstChild.textContent = "Descargar mi archivo ";
  window.addEventListener("popstate", showFromHash);
  // Si la app quedó abierta de un día para el otro, puede tocar un ajuste nuevo.
  let day = today();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || day === today() || !state.view) return;
    day = today();
    render();
    updateRates();
  });
  wide.addEventListener("change", () => state.view && render());

  await core.start();
  const found = await storage.start({ onState: paintSaveState, onReplace: replaceBook });
  if (found.kind !== "ready") return welcome(found);
  showFromHash();
  updateRates();
}

start().catch((error) => {
  console.error(error);
  $("#main").replaceChildren(h("p", { class: "notice" }, `No pude iniciar ContablePon: ${error.message}`));
});
