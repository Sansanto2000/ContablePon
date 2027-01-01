// Inflación mensual: serie oficial de INDEC y un respaldo provisorio, que tiene antes el último mes.

const rates = (() => {
  const OFFICIAL = "https://apis.datos.gob.ar/series/api/series/?ids=148.3_INIVELNAL_DICI_M_26:percent_change"
    + "&start_date=2017-01-01&limit=1000&format=json&metadata=none";
  const BACKUP = "https://api.argentinadatos.com/v1/finanzas/indices/inflacion";
  const TIMEOUT = 15_000;

  async function get(url) {
    const reply = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT), credentials: "omit", referrerPolicy: "no-referrer" });
    if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
    return reply.json();
  }
  // El oficial viene como fracción y con el día 1 del mes; el respaldo, en porcentaje y con el último día.
  const official = async () =>
    (await get(OFFICIAL)).data.filter(([, value]) => typeof value === "number").map(([date, value]) => [date.slice(0, 7), value * 100]);
  const backup = async () =>
    (await get(BACKUP)).filter((item) => typeof item.valor === "number").map((item) => [item.fecha.slice(0, 7), item.valor]);

  return {
    /** Descarga e incorpora. Devuelve cuántos meses cambiaron; falla solo si no respondió ninguno. */
    async update() {
      const [first, second] = await Promise.allSettled([official(), backup()]);
      if (first.status === "rejected" && second.status === "rejected") throw new Error("No pude consultar la inflación. Revisá la conexión.");
      return core.ask("rates", { official: first.value ?? [], backup: second.value ?? [] }).changed;
    },
  };
})();
