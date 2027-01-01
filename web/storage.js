// Dónde viven los datos: un archivo del usuario y, además, una copia de recuperación en el navegador.
//
// Con File System Access (Chrome, Edge) cada cambio se escribe solo en el archivo.
// Sin esa API (Firefox, Safari) el archivo se descarga cuando el usuario guarda.

const storage = (() => {
  const EXTENSION = ".pontecontable";
  const OLD_EXTENSION = ".contablepon"; // De cuando la app se llamaba ContablePon.
  const TYPES = [{ description: "Datos de PonteContable", accept: { "application/json": [EXTENSION, OLD_EXTENSION, ".json"] } }];
  const canWrite = "showSaveFilePicker" in window;
  const WAIT = 500;

  let handle = null; // Archivo en uso.
  let modified = 0; // Fecha del archivo la última vez que lo leímos o escribimos.
  let name = "";
  let dirty = false; // Hay cambios que no están en un archivo.
  let stamp = null; // Identifica nuestra última copia de recuperación.
  let orphan = false; // Hay una copia recuperable de un archivo que no se pudo abrir.
  let timer;
  let writing = Promise.resolve();
  let onState = () => {};
  let onReplace = () => {};

  // ---- Copia de recuperación (IndexedDB) ----

  const db = new Promise((resolve) => {
    // Conserva el nombre anterior de la app: con otro se perderían las copias ya guardadas.
    const request = indexedDB.open("contablepon", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("kv");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null); // Modo privado: se trabaja sin copia.
  });
  async function kv(mode, run) {
    const base = await db;
    if (!base) return undefined;
    return new Promise((resolve, reject) => {
      const transaction = base.transaction("kv", mode);
      const request = run(transaction.objectStore("kv"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  }
  const read = (key) => kv("readonly", (store) => store.get(key));
  const write = (key, value) => kv("readwrite", (store) => store.put(value, key));

  /**
   * Guarda lo que tiene el núcleo, salvo que otra pestaña haya guardado después que nosotros.
   * De a una por vez: dos copias superpuestas parecerían de pestañas distintas.
   */
  let drafting = Promise.resolve();
  const saveDraft = () => (drafting = drafting.catch(() => {}).then(async () => {
    const other = await read("draft");
    let { text } = core.ask("file");
    // Con otro nombre es otro libro, no otra versión de este.
    if (stamp && other && other.stamp !== stamp && other.name === name && other.text !== text) {
      if (await askConflict("Los datos cambiaron en otra pestaña.") === "theirs") {
        adoptDraft(other);
        return false;
      }
      ({ text } = core.ask("file"));
    }
    const next = crypto.randomUUID();
    await write("draft", { text, dirty, modified, name, stamp: next });
    stamp = next;
    return true;
  }));
  function adoptDraft(draft) {
    ({ dirty, stamp } = draft);
    orphan = false;
    onReplace(draft.text);
    notify();
  }

  // ---- Archivo ----

  const notify = (state) => onState({ state: state ?? (dirty ? "dirty" : "saved"), name, linked: Boolean(handle) });

  /** Insiste hasta tener respuesta: cerrar el diálogo no puede decidir qué versión se pierde. */
  async function askConflict(title, mine = "La que tengo en pantalla", theirs = "La otra versión") {
    for (;;) {
      const answer = await question(title, "Hay dos versiones distintas de tus datos. ¿Con cuál seguimos? La otra se descarta.",
        [["mine", mine], ["theirs", theirs]]);
      if (answer) return answer;
    }
  }

  async function writeFile() {
    const text = core.ask("file").text;
    try {
      const file = await handle.getFile();
      if (file.lastModified !== modified) {
        const theirs = await file.text();
        if (theirs !== text && modified) {
          if (await askConflict(`«${name}» cambió fuera de PonteContable.`, undefined, "La del archivo") === "theirs") {
            onReplace(theirs); // Si está dañado, falla acá y lo de pantalla sigue pendiente.
            modified = file.lastModified;
            dirty = false;
            stamp = null;
            await saveDraft();
            return notify();
          }
        }
      }
      notify("saving");
      const stream = await handle.createWritable();
      await stream.write(text);
      await stream.close();
      modified = (await handle.getFile()).lastModified;
      // Si hubo otro cambio mientras se escribía, sigue pendiente.
      dirty = core.ask("file").text !== text;
      await saveDraft();
      notify();
    } catch (error) {
      console.error(error);
      notify("failed");
    }
  }
  /** Las escrituras van de a una, en orden. */
  const flush = () => {
    clearTimeout(timer);
    return (writing = writing.then(() => (handle && dirty ? writeFile() : undefined)));
  };

  async function link(newHandle) {
    handle = newHandle;
    name = handle.name;
    await write("handle", handle).catch(() => {});
  }
  async function unlink() {
    handle = null;
    name = "";
    modified = 0;
    await kv("readwrite", (store) => store.delete("handle"));
  }

  /** Lee el archivo y, si la copia tiene cambios que no llegaron a guardarse, los recupera. */
  async function openHandle(newHandle, draft) {
    const file = await newHandle.getFile();
    const text = await file.text();
    core.ask("load", { text }); // Si no es válido, falla acá y no se toca nada.
    orphan = false;
    await link(newHandle);
    modified = file.lastModified;
    dirty = false;
    let current = text;
    if (draft?.dirty && draft.text !== text) {
      const mine = draft.modified === modified
        || await askConflict("Quedaron cambios sin guardar de la última vez.", "Mis cambios sin guardar", "La del archivo") === "mine";
      if (mine) {
        current = draft.text;
        dirty = true;
      }
    }
    onReplace(current);
    stamp = null;
    await saveDraft();
    notify();
    if (dirty) flush();
  }

  /** Vuelve al archivo de la última vez, o explica por qué no pudo. */
  async function reopen(saved, draft) {
    try {
      await openHandle(saved, draft);
      return { kind: "ready" };
    } catch (error) {
      console.error(error);
      orphan = Boolean(draft?.dirty);
      const message = error.name === "NotFoundError" ? "El archivo ya no está donde estaba." : error.message;
      return { kind: "failed", name: saved.name, message, draft: Boolean(draft) };
    }
  }

  window.addEventListener("beforeunload", (event) => {
    if (dirty && handle) {
      flush();
      event.preventDefault();
    }
  });
  document.addEventListener("visibilitychange", () => document.hidden && flush());

  /** Termina de escribir lo pendiente. Si no puede, falla para no perder esos cambios. */
  async function settle() {
    await flush();
    if (dirty && handle) throw new Error(`Hay cambios que no pude guardar en ${name}.`);
  }

  return {
    canWrite,
    settle,
    /** Si abrir otra cosa haría perder datos que no están en ningún archivo. */
    get unsaved() { return orphan || (dirty && !handle); },

    /** Devuelve con qué se puede seguir: {kind: "ready" | "permission" | "failed" | "none", name}. */
    async start(handlers) {
      ({ onState, onReplace } = handlers);
      const [saved, draft] = await Promise.all([read("handle"), read("draft")]).catch(() => []);
      if (saved && canWrite) {
        if (await saved.queryPermission({ mode: "readwrite" }) !== "granted") {
          orphan = Boolean(draft?.dirty);
          return { kind: "permission", name: saved.name };
        }
        return reopen(saved, draft);
      }
      if (!draft) return { kind: "none" };
      name = draft.name;
      adoptDraft(draft);
      return { kind: "ready" };
    },

    /** Retoma el archivo anterior; responde como `start`. Tiene que llamarse desde un clic. */
    async resume() {
      const [saved, draft] = await Promise.all([read("handle"), read("draft")]);
      if (await saved.requestPermission({ mode: "readwrite" }) !== "granted") throw new Error("Sin permiso no puedo abrir el archivo.");
      return reopen(saved, draft);
    },
    /** Sigue con la copia del navegador cuando el archivo ya no está. */
    async recover() {
      const draft = await read("draft");
      await unlink();
      adoptDraft({ ...draft, dirty: true });
    },

    /** Empieza con lo que hay en el núcleo, todavía sin archivo. Antes hay que llamar a `settle`. */
    async fresh() {
      await unlink();
      orphan = false;
      dirty = true;
      stamp = null;
      await saveDraft();
      notify();
    },

    /** Deja de usar el archivo y olvida la copia del navegador. */
    async close() {
      await settle();
      clearTimeout(timer);
      await drafting.catch(() => {});
      await unlink();
      await kv("readwrite", (store) => store.delete("draft"));
      orphan = dirty = false;
      stamp = null;
    },

    async open() {
      if (canWrite) {
        const [picked] = await showOpenFilePicker({ types: TYPES });
        if (await picked.requestPermission({ mode: "readwrite" }) !== "granted") throw new Error("Sin permiso no puedo guardar en ese archivo.");
        await settle();
        return openHandle(picked);
      }
      const file = await pickFile(`${EXTENSION},${OLD_EXTENSION},.json,application/json`);
      if (!file) return;
      const text = await file.text();
      core.ask("load", { text });
      ({ name } = file);
      dirty = false;
      stamp = null;
      onReplace(text);
      await saveDraft();
      notify();
    },

    /** Guarda; la primera vez, o con `pick`, pregunta dónde. */
    async save({ pick = !handle } = {}) {
      if (!canWrite) {
        name ||= `pontecontable${EXTENSION}`;
        download(name, core.ask("file").text, "application/json");
        dirty = false;
        await saveDraft();
        return notify();
      }
      if (pick) {
        await link(await showSaveFilePicker({ types: TYPES, suggestedName: name || `pontecontable${EXTENSION}` }));
        modified = 0; // El diálogo del sistema ya confirmó que se puede pisar.
      }
      dirty = true;
      await flush();
    },

    /** Después de un guardado fallido: recupera el permiso o, si el archivo ya no está, pide otro. */
    async retry() {
      const gone = await handle.getFile().then(() => false, (error) => error.name === "NotFoundError");
      if (!gone && await handle.requestPermission({ mode: "readwrite" }) !== "granted") throw new Error("Sin permiso no puedo guardar en ese archivo.");
      return this.save({ pick: gone });
    },

    /** Hay que llamarla después de cada cambio. */
    async changed() {
      dirty = true;
      notify(handle ? "saving" : "dirty");
      clearTimeout(timer);
      if (await saveDraft().catch(() => true) && handle) timer = setTimeout(flush, WAIT);
    },
  };
})();
