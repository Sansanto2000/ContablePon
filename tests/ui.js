// Prueba en navegador de dist/pontecontable.html. Requiere Playwright: `node tests/ui.js`.
// La inflación se simula para que el resultado no dependa de internet; el archivo es uno real,
// en el sistema privado del navegador, porque el cuadro de archivos no se puede automatizar.

const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const sampleBook = require("./sample.js");

const PAGE = path.join(__dirname, "../dist/pontecontable.html");
const NOW = new Date("2026-06-15T12:00:00");
const OFFICIAL = { data: [["2026-01-01", 0.0288], ["2026-02-01", 0.029], ["2026-03-01", 0.034], ["2026-04-01", 0.026]] };
const BACKUP = [{ fecha: "2026-04-30", valor: 9 }, { fecha: "2026-05-31", valor: 2.1 }];

async function main() {
  const server = http.createServer((_, reply) => reply.setHeader("content-type", "text/html").end(fs.readFileSync(PAGE)));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const only = process.argv[2];
  const results = await Promise.all(Object.entries(tests).filter(([name]) => !only || name.includes(only)).map(async ([name, test]) => {
    const context = await browser.newContext({ locale: "es-AR", viewport: { width: 1280, height: 900 } });
    context.setDefaultTimeout(8000);
    const errors = [];
    try {
      await test(await new App(context, url, errors).open(), context);
      assert.deepEqual(errors, [], "errores en la consola");
      console.log(`✓ ${name}`);
      return true;
    } catch (error) {
      console.log(`✗ ${name}\n${error.stack}`);
      return false;
    } finally {
      await context.close();
    }
  }));
  await browser.close();
  server.close();
  process.exitCode = results.every(Boolean) ? 0 : 1;
}

class App {
  constructor(context, url, errors) {
    Object.assign(this, { context, url, errors, online: true });
  }
  async open() {
    this.page = await this.context.newPage();
    const { page } = this;
    page.on("pageerror", (error) => this.errors.push(error.message));
    page.on("console", (message) => message.type() === "error" && !/ERR_FAILED/.test(message.text()) && this.errors.push(message.text()));
    await page.clock.setFixedTime(NOW);
    const serve = (body) => (route) => (this.online
      ? route.fulfill({ json: body, headers: { "access-control-allow-origin": "*" } }) : route.abort());
    await page.route("https://apis.datos.gob.ar/**", serve(OFFICIAL));
    await page.route("https://api.argentinadatos.com/**", serve(BACKUP));
    await page.addInitScript(() => {
      const file = async () => (await navigator.storage.getDirectory()).getFileHandle("mis datos.pontecontable", { create: true });
      // Los archivos privados no piden permiso y no tienen estos métodos.
      FileSystemFileHandle.prototype.queryPermission ??= async () => "granted";
      FileSystemFileHandle.prototype.requestPermission ??= async () => "granted";
      window.showSaveFilePicker = file;
      // El portapapeles es uno solo para todas las pruebas, que corren a la vez: cada página usa el suyo.
      let copied = "";
      navigator.clipboard.writeText = async (text) => { copied = text; };
      navigator.clipboard.readText = async () => copied;
      window.showOpenFilePicker = async () => [await file()];
    });
    await page.goto(this.url);
    await page.waitForSelector(".welcome, .accounts");
    return this;
  }
  click(name, role = "button") { return this.page.getByRole(role, { name, exact: true }).click(); }
  text(selector) { return this.page.locator(selector).first().innerText(); }
  async menu(name) {
    await this.click("Menú");
    await this.page.locator("#menu button", { hasText: name }).click();
  }
  /** Empieza un libro nuevo, que ya ofrece crear la primera cuenta. */
  async fresh() {
    await this.click("Nueva cuenta");
    await this.page.waitForSelector("dialog");
  }
  /** Abre un archivo con datos inventados. */
  async sample() {
    await this.overwrite(sampleBook(NOW));
    await this.click("Abrir mi archivo");
    await this.page.waitForSelector(".accounts");
  }
  async account(name) {
    if (!await this.page.locator("dialog").count()) await this.page.locator("[data-key=new-loan]").click();
    await this.page.fill("[name=name]", name);
    await this.click("Crear cuenta");
    await this.page.waitForSelector(`h1:text-is("${name}")`);
  }
  async add(kind, amount, { note = "", date } = {}) {
    await this.page.locator(".adders").getByRole("button", { name: kind }).click();
    await this.page.fill("[name=amount]", amount);
    await this.page.fill("[name=note]", note);
    if (date) await this.page.fill("[name=date]", date);
    await this.page.click("dialog .primary");
    await this.page.waitForSelector("dialog", { state: "detached" });
  }
  async balance(currency = "ARS") {
    return (await this.text(`[data-balance=${currency}] strong`)).replace(/\s/g, " ");
  }
  file() {
    return this.page.evaluate(async () => (await (await showSaveFilePicker()).getFile()).text());
  }
  /** Cambia el archivo como si lo hubiera tocado otro programa. */
  overwrite(text) {
    return this.page.evaluate(async (content) => {
      const stream = await (await showSaveFilePicker()).createWritable();
      await stream.write(content);
      await stream.close();
    }, text);
  }
  saved() { return this.page.waitForFunction(() => document.querySelector("#save-state").textContent.startsWith("Guardado en")); }
}

const tests = {
  async "cargar, editar, borrar y deshacer"(app) {
    const { page } = app;
    await app.fresh();
    await page.keyboard.press("Escape");
    // Sin cuentas: una sola forma de crear la primera, y nada más alrededor.
    assert.equal(await page.getByRole("button", { name: "Nueva cuenta" }).count(), 1);
    assert.equal(await page.locator("#side").isVisible(), false);
    assert.equal(await page.locator("#save-state").isVisible(), false);
    assert.equal(await page.locator("#tools").isVisible(), false, "cerrar el formulario no empieza nada");
    await app.click("Nueva cuenta");
    await app.click("Crear cuenta");
    assert.match(await app.text(".problem"), /nombre/);
    await page.click("dialog .more summary");
    const hint = page.getByText("Un fondo propio, como tus ahorros");
    assert.equal(await hint.isVisible(), false);
    await page.check("[name=kind][value=own]");
    assert.equal(await hint.isVisible(), true);
    await page.check("[name=kind][value=loan]");
    assert.equal(await hint.isVisible(), false);
    await app.account("Ana");
    assert.equal(await page.getByRole("button", { name: "Nueva cuenta" }).count(), 1);
    await app.add("Presté", "1.000", { note: "Compra", date: "2026-03-31" });
    // 1000 · 1,034 · 1,026 · 1,021
    await page.waitForFunction(() => document.querySelector("[data-balance=ARS] strong").textContent.includes("1.083,16"));
    await app.add("Me devolvieron", "83,16");
    assert.equal(await app.balance(), "$ 1.000,00");
    // Los dólares se declaran. Recién ahí aparecen las solapas, y pesos sigue siendo la principal.
    assert.equal(await page.getByRole("tab").count(), 0);
    await page.click("[data-key=edit-account]");
    await page.check("[name=dollars]");
    await app.click("Guardar");
    await page.waitForSelector("dialog", { state: "detached" });
    assert.equal(await app.balance(), "$ 1.000,00");
    await page.click("[data-key=tab-USD]");
    await app.add("Presté", "50");
    assert.equal(await app.balance("USD"), "US$ 50,00");
    assert.equal(await page.getAttribute("[data-key=tab-USD]", "aria-selected"), "true");

    await page.click("[data-key=tab-ARS]");
    await page.click(".open:has-text('Compra')");
    assert.equal(await page.inputValue("[name=amount]"), "1000");
    await page.fill("[name=amount]", "2000");
    await app.click("Guardar");
    assert.equal(await app.balance(), "$ 2.083,17");
    await page.click(".open:has-text('Compra')");
    await app.click("Borrar");
    assert.equal(await app.balance(), "$ 83,16");
    assert.match(await app.text("[data-balance=ARS] span"), /Debés/);
    await page.locator("#toast").getByRole("button", { name: "Deshacer" }).click();
    assert.equal(await app.balance(), "$ 2.083,17");
    await page.keyboard.press("Control+y");
    assert.equal(await app.balance(), "$ 83,16");
  },

  async "solo lo necesario a la vista"(app) {
    const { page } = app;
    await app.fresh();
    await app.account("Ana");
    await app.add("Presté", "100");
    assert.equal(await page.getByRole("tab").count(), 0, "sin dólares no hay moneda que elegir");
    assert.equal(await page.locator("#search").count(), 0);
    await page.keyboard.press("n");
    assert.equal(await page.isVisible("[name=category]"), false);
    assert.equal(await page.locator("dialog [name=currency]").count(), 0, "la moneda la define la solapa");
    // El medio es opcional: elegir otro reemplaza, y repetir lo quita.
    await page.check("[name=method][value=cash]");
    await page.check("[name=method][value=transfer]");
    assert.equal(await page.isChecked("[name=method][value=cash]"), false);
    await page.uncheck("[name=method][value=transfer]");
    await page.fill("[name=amount]", "-40");
    await page.click("dialog .more summary");
    await page.check("[name=kind][value=adjust]");
    assert.equal(await page.isChecked("[name=kind][value=loan]"), false);
    await app.click("Guardar");
    await page.waitForSelector("dialog", { state: "detached" });
    assert.equal(await app.balance(), "$ 60,00");
  },

  async "errores junto al campo"(app) {
    const { page } = app;
    await app.fresh();
    await app.account("Ana");
    await page.keyboard.press("n");
    for (const [amount, message] of [["", "Falta el importe"], ["12,345", "No entiendo"], ["-5", "sin signo"], ["0", "cero"]]) {
      await page.fill("[name=amount]", amount);
      await app.click("Guardar");
      assert.match(await app.text(".problem"), new RegExp(message));
      assert.equal(await page.evaluate(() => document.activeElement.name), "amount");
    }
    await page.fill("[name=amount]", "5");
    await page.fill("[name=date]", "2026-07-01");
    await app.click("Guardar");
    assert.match(await app.text(".problem"), /todavía no llegó/);
    await page.keyboard.press("Escape");
    await app.page.click("[data-key=new-loan]");
    await page.fill("[name=name]", "ana");
    await app.click("Crear cuenta");
    assert.match(await app.text(".problem"), /Ya hay una cuenta/);
  },

  async "importe: solo números y dos decimales"(app) {
    const { page } = app;
    await app.fresh();
    await app.account("Ana");
    const type = async (name, text) => {
      await page.fill(`[name=${name}]`, "");
      await page.type(`[name=${name}]`, text);
      return page.inputValue(`[name=${name}]`);
    };
    await page.keyboard.press("n");
    for (const [text, expected] of [["1000,555", "1000,55"], ["1000.555", "1000.55"], ["1.500,999", "1.500,99"], ["abc", ""], ["1a5e0 0$", "1500"], ["-20", "-20"], ["5-,5,5", "5,55"], ["1.234.567,89", "1.234.567,89"]]) {
      assert.equal(await type("amount", text), expected);
    }
    // Se puede seguir corrigiendo la parte entera.
    await page.keyboard.press("Home");
    await page.keyboard.type("2");
    assert.equal(await page.inputValue("[name=amount]"), "21.234.567,89");
    const paste = async (text) => {
      await page.fill("[name=amount]", "7");
      await page.focus("[name=amount]");
      await page.keyboard.press("Control+a");
      await page.evaluate((value) => document.execCommand("insertText", false, value), text);
      return page.inputValue("[name=amount]");
    };
    assert.equal(await paste("US$ 1.500,50"), "1.500,50");
    assert.equal(await paste("hola"), "7");
    assert.equal(await type("amount", "1000,555"), "1000,55");
    await app.click("Guardar");
    await page.waitForSelector("dialog", { state: "detached" });
    assert.equal(await app.balance(), "$ 1.000,55");

    await app.menu("Inflación");
    await page.click("dialog .more summary");
    assert.equal(await type("value", "2x,255%"), "2,25");
  },

  async "guardar solo en el archivo y retomarlo"(app) {
    const { page } = app;
    await app.fresh();
    await app.account("Ana");
    await app.add("Presté", "100", { note: "Uno" });
    await app.click("Guardar en un archivo");
    await app.saved();
    await app.add("Presté", "200", { note: "Dos" });
    await page.waitForTimeout(700);
    await app.saved();
    const text = await app.file();
    assert.equal(JSON.parse(text).accounts[0].moves.length, 2);

    await page.reload();
    await page.waitForSelector(".accounts");
    await app.saved();
    assert.equal(await app.balance(), "$ 300,00");

    // Otro programa cambió el archivo: hay que elegir, y Escape no elige.
    await app.overwrite(text.replace("Uno", "Afuera"));
    await app.add("Presté", "400");
    await page.waitForSelector("dialog:has-text('cambió fuera')");
    await page.keyboard.press("Escape");
    await page.waitForSelector("dialog:has-text('cambió fuera')");
    await app.click("La del archivo");
    await page.waitForSelector(".open:has-text('Afuera')");
    assert.equal(await app.balance(), "$ 300,00");

    await app.overwrite(text);
    await app.add("Presté", "400");
    await app.click("La que tengo en pantalla");
    await app.saved();
    assert.equal(JSON.parse(await app.file()).accounts[0].moves.length, 3);

    // Empezar otro libro no puede tocar el archivo anterior.
    await app.menu("Volver al inicio");
    await page.waitForSelector("main >> text=Abrir mi archivo");
    await app.fresh();
    await app.account("Beto");
    assert.equal(JSON.parse(await app.file()).accounts[0].moves.length, 3);
    await app.menu("Volver al inicio");
    await app.click("Descartar y seguir");
    await page.waitForSelector("main >> text=Abrir mi archivo");
    await app.click("Abrir mi archivo");
    await app.saved();
    assert.equal(await app.balance(), "$ 700,00");
  },

  async "el archivo desaparece"(app) {
    const { page } = app;
    await app.fresh();
    await app.account("Ana");
    await app.click("Guardar en un archivo");
    await app.saved();
    await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry("mis datos.pontecontable"));
    await app.add("Presté", "100");
    await page.waitForSelector("#save-state:has-text('No pude guardar')");
    app.errors.length = 0;
    await app.click("Reintentar");
    await app.saved();
    assert.equal(JSON.parse(await app.file()).accounts[0].moves.length, 1);
  },

  async "Atrás no queda atrapado"(app) {
    const { page } = app;
    await app.sample();
    const entries = () => page.evaluate(() => history.length);
    const before = await entries();
    await page.click(".accounts a:has-text('Bruno')");
    await page.goBack();
    await page.waitForSelector("main h1:text-is('Lucía')");
    assert.equal(await entries(), before + 1);
    await page.click(".accounts a:has-text('Bruno')");
    await page.focus(".skip");
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement.id), "main");
    assert.equal(await app.text("main h1"), "Bruno");
  },

  async "volver al inicio"(app) {
    const { page } = app;
    const start = () => page.waitForSelector("main >> text=Abrir mi archivo");
    // Borrar la última cuenta muestra lo mismo, y se puede deshacer.
    await app.fresh();
    await app.account("Ana");
    await page.click("[data-key=edit-account]");
    await app.click("Borrar");
    await page.waitForSelector("dialog:has-text('¿Borrar')");
    await app.click("Borrar");
    await start();
    assert.equal(await page.isVisible("#side"), false);
    await page.keyboard.press("Control+z");
    await page.waitForSelector("h1:text-is('Ana')");

    // Con datos solo en el navegador, avisa antes.
    await app.menu("Volver al inicio");
    await app.click("Cancelar");
    assert.equal(await app.text("main h1"), "Ana");
    await app.click("Guardar en un archivo");
    await app.saved();
    await app.menu("Volver al inicio");
    await start();
    assert.equal(await page.isVisible("#side"), false);
    assert.equal(await page.isVisible("#save-state"), false);
    await page.reload();
    await start();
    await app.click("Abrir mi archivo");
    await page.waitForSelector("h1:text-is('Ana')");
  },

  async "archivo dañado"(app) {
    const { page } = app;
    await app.overwrite("no es json");
    await app.click("Abrir mi archivo");
    await page.waitForSelector("#toast.on:has-text('dañado')");
    await app.fresh();
    await app.account("Ana");
    await app.menu("Abrir archivo");
    await app.click("Cancelar"); // Avisa: lo cargado está solo en el navegador.
    assert.equal(await app.text("h1"), "Ana");
    await app.click("Guardar en un archivo");
    await app.saved();
    await app.overwrite("roto");
    await page.reload();
    await page.waitForSelector(".welcome .notice");
    await app.click("Recuperar la última copia");
    await page.waitForSelector(".accounts");
    assert.equal(await app.text("main h1"), "Ana");
    assert.equal(await app.file(), "roto", "recuperar no pisa el archivo");
    app.errors.length = 0; // El motivo queda en la consola a propósito.
  },

  async "permiso para retomar el archivo"(app) {
    const { page } = app;
    await app.fresh();
    await app.account("Ana");
    await app.click("Guardar en un archivo");
    await app.saved();
    await page.addInitScript(() => { FileSystemFileHandle.prototype.queryPermission = async () => "prompt"; });
    await page.reload();
    await app.click("Seguir con mis datos.pontecontable");
    await app.saved();
    assert.equal(await app.text("main h1"), "Ana");
    // Si el archivo dejó de servir, tiene que explicarlo.
    await app.overwrite("roto");
    await page.reload();
    await app.click("Seguir con mis datos.pontecontable");
    await page.waitForSelector(".welcome .notice:has-text('No pude abrir')");
    app.errors.length = 0;
  },

  async "sin acceso a archivos (Firefox)"(app) {
    const { page } = app;
    await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
    await page.reload();
    await app.fresh();
    await app.account("Ana");
    await app.add("Presté", "100");
    const downloading = page.waitForEvent("download");
    await app.click("Guardar");
    const saved = await (await downloading).path();
    await page.waitForSelector("#save-state:has-text('Descargado')");
    await app.add("Presté", "50");
    await page.reload(); // Lo no descargado sigue en el navegador.
    await page.waitForSelector(".accounts");
    assert.equal(await app.balance(), "$ 150,00");
    assert.match(await app.text("#save-state"), /Cambios sin guardar/);
    const choosing = page.waitForEvent("filechooser");
    await app.menu("Abrir archivo");
    await app.click("Descartar y seguir");
    await (await choosing).setFiles({ name: "x.contablepon", mimeType: "application/json", buffer: fs.readFileSync(saved) });
    await page.waitForFunction(() => document.querySelector("[data-balance=ARS] strong").textContent.includes("100,00"));
  },

  async "dos pestañas"(app, context) {
    await app.fresh();
    await app.account("Ana");
    const other = await new App(context, app.url, app.errors).open();
    await other.account("Beto");
    await app.account("Carla");
    await app.page.waitForSelector("dialog:has-text('otra pestaña')");
    await app.click("La otra versión");
    await app.page.waitForSelector(".accounts:has-text('Beto')");
    assert.equal(await app.page.locator(".accounts:has-text('Carla')").count(), 0);
  },

  async "inflación: sin internet, manual y publicada"(app) {
    const { page } = app;
    app.online = false;
    await app.fresh();
    await app.account("Ana");
    await app.add("Presté", "1000", { date: "2026-04-10" });
    assert.match(await app.text("main .notice"), /abril 2026, mayo 2026/);
    assert.equal(await app.balance(), "$ 1.000,00");

    await app.menu("Inflación");
    await app.click("Actualizar ahora");
    await page.waitForSelector("#toast.on:has-text('Revisá la conexión')");
    await page.click("dialog .more summary");
    await page.fill("[name=value]", "10");
    await app.click("Guardar índice");
    await page.waitForSelector("dialog td:has-text('Cargado a mano')");
    app.online = true;
    await app.click("Actualizar ahora");
    await page.waitForSelector("dialog td:has-text('INDEC')");
    // Abril sale de INDEC (2,6) y no del respaldo (9); mayo queda como se cargó.
    assert.equal(await app.balance(), "$ 1.128,60");
    await app.click("Guardar índice"); // Vacío: vuelve al publicado.
    await page.waitForSelector("dialog td:has-text('Provisorio')");
    assert.equal(await app.balance(), "$ 1.047,55");

    // Al volver a abrir, el oficial ya está y reemplaza solo al provisorio.
    await page.keyboard.press("Escape");
    await app.click("Guardar en un archivo");
    await app.saved();
    await page.route("https://apis.datos.gob.ar/**", (route) => route.fulfill({
      json: { data: [...OFFICIAL.data, ["2026-05-01", 0.03]] }, headers: { "access-control-allow-origin": "*" },
    }));
    await page.reload();
    await page.waitForSelector("[data-balance=ARS]:has-text('1.056,78')");
    await page.waitForTimeout(700);
    await app.saved();
    assert.match(await app.file(), /"2026-05": \{\s*"value": 300,\s*"source": "indec"/);
  },

  async "buscar, filtrar, exportar y compartir"(app) {
    const { page } = app;
    await app.sample();
    await page.keyboard.press("/");
    await page.keyboard.type("FARMÁCIA");
    assert.equal(await page.locator(".moves .line").count(), 1);
    await page.fill("#search", "zzz");
    assert.match(await app.text(".moves"), /Nada coincide/);
    await page.fill("#search", "me devolvieron");
    assert.equal(await page.locator(".moves .line").count(), 2);

    const downloading = page.waitForEvent("download");
    await app.menu("Exportar todo");
    const csv = fs.readFileSync(await (await downloading).path(), "utf8");
    assert.match(csv, /^\ufeffCuenta;Fecha;/);
    assert.match(csv, /Ahorros;.*;USD;Ingreso;200,00;1.400,00;Efectivo;;Compra/);
    await app.click("Compartir");
    await app.click("Copiar texto");
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^Lucía · resumen al 15\/06\/2026/);
  },

  async "saldar una cuenta la archiva"(app) {
    const { page } = app;
    await app.fresh();
    await app.account("Ana");
    assert.equal(await page.locator("#side summary").count(), 0);
    await app.add("Presté", "100");
    await app.add("Me devolvieron", "100");
    await page.waitForSelector("#side summary:has-text('Archivadas (1)')");
    assert.equal(await app.text("main h1"), "Ana");
    await page.click("[data-key=edit-account]");
    assert.equal(await page.getByRole("button", { name: /rchivar/ }).count(), 0);
    await page.keyboard.press("Escape");
    await page.waitForSelector("dialog", { state: "detached" });
    await app.add("Presté", "50");
    assert.equal(await page.locator("#side summary").count(), 0);
  },

  async "agregar un fondo propio"(app) {
    const { page } = app;
    await app.fresh();
    await app.account("Ana");
    // Desde el + de cada sección, el tipo no se pregunta.
    await page.click("[data-key=new-loan]");
    assert.equal(await page.locator("dialog [type=radio]").count(), 0);
    await page.keyboard.press("Escape");
    await page.waitForSelector("dialog", { state: "detached" });
    await app.click("Nuevo fondo propio");
    assert.equal(await page.locator("dialog [type=radio]").count(), 0);
    await page.fill("[name=name]", "Viaje");
    await app.click("Crear cuenta");
    await page.waitForSelector("h1:text-is('Viaje')");
    assert.equal(await page.locator("#side section:has-text('Fondos propios') .accounts li").count(), 1);
  },

  async "solo con teclado"(app) {
    const { page } = app;
    await app.sample();
    const active = () => page.evaluate(() => document.activeElement.dataset.key ?? document.activeElement.className);
    await page.focus("[data-key=tab-ARS]");
    await page.keyboard.press("ArrowRight");
    assert.equal(await active(), "tab-USD");
    await page.keyboard.press("d");
    await page.keyboard.type("10");
    assert.equal(await page.isChecked("[name=kind][value=repayment]"), true);
    await page.keyboard.press("Enter");
    await page.waitForSelector("dialog", { state: "detached" });
    assert.equal(await app.balance("USD"), "US$ 190,00");
    assert.equal(await active(), "tab-USD", "el foco vuelve a donde estaba");
    await page.focus(".moves .open");
    const first = await active();
    await page.keyboard.press("ArrowDown");
    assert.notEqual(await active(), first);
    await page.keyboard.press("?");
    await page.uncheck("dialog input[type=checkbox]");
    await page.keyboard.press("Escape");
    await page.waitForSelector("dialog", { state: "detached" });
    await page.keyboard.press("n");
    assert.equal(await page.locator("dialog").count(), 0);
  },

  async "celular"(app) {
    const { page } = app;
    await page.setViewportSize({ width: 360, height: 740 });
    await app.sample();
    await page.waitForSelector("#side .accounts");
    assert.equal(await page.isVisible("#main"), false);
    await page.click(".accounts a:has-text('Obra')");
    assert.equal(await app.text("main h1"), "Obra del patio");
    const overflow = () => page.evaluate(() => document.querySelector("#main").scrollWidth - document.querySelector("#main").clientWidth);
    assert.equal(await overflow(), 0);
    await page.goBack();
    assert.equal(await page.isVisible("#side"), true);
    await page.goForward();
    await app.click("Volver a las cuentas");
    assert.equal(await page.isVisible("#side"), true);
  },

  async "no habla con nadie más"(app) {
    const { page } = app;
    const blocked = await page.evaluate(() => fetch("https://example.com/").then(() => false, () => true));
    assert.equal(blocked, true);
    app.errors.length = 0;
  },
};

main();
