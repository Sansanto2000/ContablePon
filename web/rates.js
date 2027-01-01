// Inflación mensual: solo la serie oficial de INDEC.

const rates = (() => {
  const SERIES = "https://apis.datos.gob.ar/series/api/series/?ids=148.3_INIVELNAL_DICI_M_26:percent_change"
    + "&start_date=2017-01-01&limit=1000&format=json&metadata=none";
  const TIMEOUT = 15_000;

  async function download() {
    const reply = await fetch(SERIES, { signal: AbortSignal.timeout(TIMEOUT), credentials: "omit", referrerPolicy: "no-referrer" });
    if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
    // Cada dato viene como fracción y con el día 1 del mes.
    return (await reply.json()).data.filter(([, value]) => typeof value === "number").map(([date, value]) => [date.slice(0, 7), value * 100]);
  }

  return {
    /** Descarga e incorpora. Devuelve cuántos meses cambiaron. */
    async update() {
      const official = await download().catch(() => { throw new Error("No pude consultar la inflación. Revisá la conexión."); });
      return core.ask("rates", { official }).changed;
    },
  };
})();
