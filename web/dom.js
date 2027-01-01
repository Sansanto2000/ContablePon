// Ayudas para construir la interfaz. Los textos van siempre como nodos, nunca como HTML.

const $ = (selector, root = document) => root.querySelector(selector);

/** h("button", { class: "primary", onclick }, "Guardar") */
function h(tag, props, ...children) {
  const node = document.createElement(tag);
  setProps(node, props);
  node.append(...children.flat(Infinity).filter((child) => child != null && child !== false));
  return node;
}

function s(tag, props, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  setProps(node, props);
  node.append(...children.flat(Infinity).filter(Boolean));
  return node;
}

function setProps(node, props) {
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "value" || key === "checked" || key === "selected") node[key] = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
}

const ICONS = {
  menu: "M4 6h16M4 12h16M4 18h16",
  undo: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  redo: "m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3",
  plus: "M12 5v14M5 12h14",
  back: "m15 18-6-6 6-6",
  in: "M12 4v14M6 12l6 6 6-6",
  out: "M12 20V6M6 12l6-6 6 6",
  adjust: "M5 9h14M5 15h14",
  opening: "M6 21V4h11l-2.5 4L17 12H6",
  inflation: "M4 17l5-6 4 3 7-8M15 6h5v5",
  edit: "M4 20h4L19 9l-4-4L4 16z",
  share: "M12 15V4M8 7l4-4 4 4M5 13v7h14v-7",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  close: "M6 6l12 12M18 6 6 18",
  folder: "M3 18.5v-13h6l2.5 3H19v3M3 18.5l3-7h16l-3 7z",
  person: "M12 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20.5a8 6.5 0 0 1 16 0z",
  savings: "M3 18.25h6a1.75 1.75 0 0 1 0 3.5H3a1.75 1.75 0 0 1 0-3.5zM15 18.25h6a1.75 1.75 0 0 1 0 3.5h-6a1.75 1.75 0 0 1 0-3.5zM4.75 12.25h6a1.75 1.75 0 0 1 0 3.5h-6a1.75 1.75 0 0 1 0-3.5zM14 10.5l2.5-3 2.25 2.25L22.5 4M18 3.5h4.75v4.75",
  alert: "M12 8v5M12 16.5v.01M12 3 2.5 20h19z",
};
const icon = (name) =>
  s("svg", { viewBox: "0 0 24 24", class: `ico ico-${name}`, "aria-hidden": "true" }, s("path", { d: ICONS[name] }));

// ---- Formatos argentinos ----

const moneyFormat = {};
for (const currency of ["ARS", "USD"]) {
  const options = { style: "currency", currency };
  moneyFormat[currency] = new Intl.NumberFormat("es-AR", options);
  moneyFormat[`${currency}+`] = new Intl.NumberFormat("es-AR", { ...options, signDisplay: "exceptZero" });
}
const minus = (text) => text.replace("-", "−");
const money = (cents, currency) => minus(moneyFormat[currency].format(cents / 100));
const signed = (cents, currency) => minus(moneyFormat[`${currency}+`].format(cents / 100));
/** Como se escribiría a mano: `1500,5` */
const editable = (cents) => (cents / 100).toLocaleString("es-AR", { useGrouping: false, maximumFractionDigits: 2 });
/** Para los listados: sin centavos en pesos, y en dólares solo si los hay. El detalle siempre es exacto. */
const brief = (cents, currency) => minus(new Intl.NumberFormat("es-AR", {
  style: "currency", currency, signDisplay: "negative", ...(currency === "ARS" ? { maximumFractionDigits: 0 } : { trailingZeroDisplay: "stripIfInteger" }),
}).format(cents / 100));
const percent = (rate) => `${(rate / 100).toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 2 })} %`;
const compact = (cents) => minus((cents / 100).toLocaleString("es-AR", { notation: "compact", maximumFractionDigits: 1 }));

const MONTHS = "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre".split(" ");
/** "2026-03" → "marzo 2026" */
const monthName = (month) => `${MONTHS[+month.slice(5, 7) - 1]} ${month.slice(0, 4)}`;
const monthShort = (month) => `${MONTHS[+month.slice(5, 7) - 1].slice(0, 3)} ${month.slice(2, 4)}`;
const capital = (text) => text[0].toUpperCase() + text.slice(1);
const dateLocal = (date) => date.split("-").reverse().join("/");
const today = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** Para buscar sin importar mayúsculas ni tildes. */
const fold = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// ---- Avisos ----

let toastTimer;
function toast(text, action) {
  const box = $("#toast");
  box.replaceChildren(text, action ? h("button", { onclick: () => { hideToast(); action.run(); } }, action.label) : "");
  box.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? 9000 : 4500);
}
const hideToast = () => $("#toast").classList.remove("on");

// ---- Diálogos ----

/** Abre un diálogo modal y lo quita del documento al cerrarse. Resuelve con su `returnValue`. */
function openDialog(title, content, { wide = false } = {}) {
  const id = `dialog-${openDialog.count = (openDialog.count ?? 0) + 1}`;
  const close = h("button", { type: "button", class: "icon", "aria-label": "Cerrar", onclick: () => dialog.close("") }, icon("close"));
  const dialog = h("dialog", { "aria-labelledby": id, class: wide && "wide" },
    h("div", { class: "dialog-head" }, h("h2", { id }, title), close), content);
  const { key } = document.activeElement?.dataset ?? {};
  document.body.append(dialog);
  dialog.showModal();
  const closed = new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      dialog.remove();
      // El botón que lo abrió pudo haberse redibujado mientras tanto.
      if (key && document.activeElement === document.body) $(`[data-key="${CSS.escape(key)}"]`)?.focus();
      resolve(dialog.returnValue);
    }, { once: true });
  });
  return { dialog, closed };
}

/** Pregunta con botones. `choices`: [valor, texto, clase]. Escape devuelve "". */
function question(title, text, choices) {
  const buttons = choices.map(([value, label, kind]) =>
    h("button", { type: "button", class: kind, onclick: () => dialog.close(value) }, label));
  const { dialog, closed } = openDialog(title, [h("p", {}, text), h("div", { class: "actions" }, buttons)]);
  return closed;
}

const NUMBER = {
  // En un importe, la coma es decimal y el punto separa miles: `1.500` vale, pero `1500.555` no puede serlo.
  amount: { shape: /^-?[\d.]*,?\d*$/, extraDecimal: /,\d{3}|^-?\d{4,}\.\d{3}$/ },
  percent: { shape: /^-?\d*[.,]?\d*$/, extraDecimal: /[.,]\d{3}/ },
};

/**
 * Ignora lo que no es un número y la tecla que agregaría un tercer decimal.
 * Un pegado con decimales de más queda a la vista, y el núcleo lo rechaza: recortarlo cambiaría el importe sin avisar.
 */
function numeric(input, kind) {
  const { shape, extraDecimal } = NUMBER[kind];
  let before;
  const remember = () => { before = [input.value, input.selectionStart, input.selectionEnd]; };
  remember();
  input.addEventListener("beforeinput", remember);
  input.addEventListener("input", ({ inputType, data }) => {
    if (!inputType?.startsWith("insert")) return remember();
    const typed = inputType === "insertCompositionText" || (inputType === "insertText" && data?.length === 1);
    if (!typed) {
      const clean = input.value.replace(/US\$|[$%\s]/gi, "").replace("−", "-"); // Pegado: «US$ 1.500,50».
      if (clean !== input.value) input.value = clean;
    }
    if (shape.test(input.value) && !(typed && extraDecimal.test(input.value))) return remember();
    const [value, start, end] = before;
    input.value = value;
    input.setSelectionRange(start, end);
  });
  return input;
}

/** Muestra el error del núcleo junto al campo que lo causó. */
function showProblem(form, error) {
  clearProblems(form);
  const input = error.field && form.elements[error.field];
  const message = h("p", { class: "problem", id: "problem", role: "alert" }, icon("alert"), error.message);
  if (input instanceof Element) {
    const folded = input.closest("details");
    if (folded) folded.open = true;
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", "problem");
    input.closest(".field").append(message);
    input.focus();
  } else {
    $(".actions", form).before(message);
  }
}
function clearProblems(form) {
  $(".problem", form)?.remove();
  for (const input of form.querySelectorAll("[aria-invalid]")) {
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
  }
}

const field = (label, input, hint) =>
  h("div", { class: "field" }, h("label", {}, h("span", {}, label), input), hint && h("p", { class: "hint" }, hint));

/** Lo que casi nunca hace falta, a un clic. */
const more = (label, open, ...content) =>
  h("details", { class: "more", open }, h("summary", {}, label), h("div", { class: "form" }, content));

/** Grupo de opciones excluyentes con aspecto de botones. `options`: [valor, texto, ícono]. Si es `optional`, se puede destildar. */
const choice = (legend, name, options, current, { hideLegend = false, optional = false } = {}) =>
  h("fieldset", { class: "choice" }, h("legend", { class: hideLegend && "sr" }, legend),
    h("div", {}, options.map(([value, label, glyph]) =>
      h("label", {}, h("input", { type: optional ? "checkbox" : "radio", name, value, checked: value === current, onchange: optional && onlyOne }), h("span", {}, glyph && icon(glyph), label)))));

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function pickFile(accept) {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept });
    input.addEventListener("change", () => resolve(input.files[0]));
    input.addEventListener("cancel", () => resolve());
    input.click();
  });
}
function onlyOne({ target }) {
  for (const other of target.closest("fieldset").querySelectorAll("input")) if (other !== target) other.checked = false;
}
