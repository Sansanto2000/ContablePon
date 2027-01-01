// Evolución del saldo al cierre de cada mes o, si hay poca historia, de cada día. Los mismos valores están en la tabla de movimientos.

const HEIGHT = 140;
const PAD = { top: 12, right: 12, bottom: 24, left: 52 };

/** Marcas redondas que cubren el rango, incluido el cero. */
function ticks(min, max, count = 3) {
  const raw = (max - min || 1) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= raw);
  const out = [];
  for (let i = Math.floor(min / step); i * step < max + step; i++) out.push(i * step);
  return out;
}

// Un punto es un mes (`2026-05`) o un día (`2026-05-30`).
const when = (at) => (at.length > 7 ? dateLocal(at) : capital(monthName(at)));
const short = (at) => (at.length > 7 ? `${+at.slice(8)} ${monthShort(at).split(" ")[0]}` : monthShort(at));

function balanceChart(history, currency, label) {
  const box = h("div", { class: "chart", tabindex: "0", role: "img" });
  const tip = h("div", { class: "tip", hidden: true });
  const values = history.map((point) => point.balance);
  const marks = ticks(Math.min(0, ...values), Math.max(0, ...values));
  const [low, high] = [marks[0], marks.at(-1)];
  let active = -1;
  let draw = () => {};

  const describe = (i) => `${when(history[i].at)}: ${money(values[i], currency)}`;
  box.setAttribute("aria-label", `${label}. ${describe(0)}. ${describe(values.length - 1)}. Flechas para recorrer.`);

  function paint() {
    const width = box.clientWidth;
    if (!width) return;
    const x = (i) => PAD.left + (i / (values.length - 1)) * (width - PAD.left - PAD.right);
    const y = (value) => PAD.top + ((high - value) / (high - low)) * (HEIGHT - PAD.top - PAD.bottom);
    const path = values.map((value, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(value).toFixed(1)}`).join("");
    const every = Math.ceil(values.length / Math.max(2, Math.floor((width - PAD.left) / 76)));
    const cursor = s("g", { class: "cursor", visibility: "hidden" },
      s("line", { y1: PAD.top, y2: HEIGHT - PAD.bottom }), s("circle", { r: 5 }));

    const svg = s("svg", { width, height: HEIGHT, "aria-hidden": "true" },
      marks.map((mark) => [
        s("line", { class: mark === 0 ? "axis" : "grid", x1: PAD.left, x2: width - PAD.right, y1: y(mark), y2: y(mark) }),
        s("text", { x: PAD.left - 8, y: y(mark) + 4, "text-anchor": "end" }, compact(mark)),
      ]),
      history.map((point, i) => {
        // Desde el final hacia atrás, para que el mes actual siempre tenga etiqueta.
        if ((values.length - 1 - i) % every) return null;
        const anchor = i === values.length - 1 ? "end" : i === 0 ? "start" : "middle";
        return s("text", { x: x(i), y: HEIGHT - 6, "text-anchor": anchor }, short(point.at));
      }),
      s("path", { class: "area", d: `${path}L${x(values.length - 1)} ${y(0)}L${x(0)} ${y(0)}Z` }),
      s("path", { class: "line", d: path }),
      cursor);
    box.replaceChildren(svg, tip);

    draw = () => {
      tip.hidden = active < 0;
      cursor.setAttribute("visibility", active < 0 ? "hidden" : "visible");
      if (active < 0) return;
      cursor.setAttribute("transform", `translate(${x(active)} 0)`);
      cursor.lastChild.setAttribute("cy", y(values[active]));
      tip.replaceChildren(h("strong", {}, money(values[active], currency)), h("span", {}, when(history[active].at)));
      const half = tip.offsetWidth / 2;
      tip.style.left = `${Math.min(Math.max(x(active), half), width - half)}px`;
    };
    draw();
    box.onpointermove = (event) => {
      const at = event.clientX - box.getBoundingClientRect().left;
      move(Math.round(((at - PAD.left) / (width - PAD.left - PAD.right)) * (values.length - 1)));
    };
  }
  function move(to) {
    active = Math.min(Math.max(to, 0), values.length - 1);
    draw();
  }

  box.addEventListener("pointerleave", () => { active = -1; draw(); });
  box.addEventListener("blur", () => { active = -1; draw(); });
  box.addEventListener("focus", () => box.matches(":focus-visible") && move(values.length - 1));
  box.addEventListener("keydown", (event) => {
    const to = { ArrowLeft: active - 1, ArrowRight: active + 1, Home: 0, End: values.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    move(to);
    box.setAttribute("aria-label", describe(active));
  });
  new ResizeObserver(paint).observe(box);
  return box;
}
