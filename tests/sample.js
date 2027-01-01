// Un libro con datos inventados, relativos a la fecha que se le pasa.

module.exports = (now = new Date()) => {
  const day = (back, date) => {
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
};
