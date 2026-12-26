// Puente con el núcleo en Rust: mensajes JSON de ida y vuelta.

const core = (() => {
  let wasm;

  function send(name, bytes) {
    const input = wasm.alloc(bytes.length);
    new Uint8Array(wasm.memory.buffer, input, bytes.length).set(bytes);
    const packed = wasm[name](input, bytes.length);
    const output = Number(packed >> 32n);
    const length = Number(packed & 0xffffffffn);
    const text = new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, output, length));
    wasm.release(output, length);
    const reply = JSON.parse(text);
    if (reply.error) throw Object.assign(new Error(reply.error), { field: reply.field });
    return reply;
  }

  return {
    async start() {
      const bytes = Uint8Array.from(atob(WASM), (c) => c.charCodeAt(0));
      wasm = (await WebAssembly.instantiate(bytes)).instance.exports;
    },
    /** Lanza un Error con `field` si el núcleo rechaza el pedido. */
    ask: (op, data = {}) => send("handle", new TextEncoder().encode(JSON.stringify({ op, ...data }))),
    readSheet(bytes) {
      try {
        return send("read_sheet", bytes);
      } catch (error) {
        if (error instanceof WebAssembly.RuntimeError) throw new Error("La planilla está dañada y no se puede leer.");
        throw error;
      }
    },
  };
})();
