//! Salidas para usar fuera de la app: CSV y resumen en texto.

use crate::date::Date;
use crate::ledger::{kind_name, ledger, Ledger, Line};
use crate::model::{Account, AccountKind, Book, Currency, Method};
use crate::money;

const CURRENCIES: [Currency; 2] = [Currency::Ars, Currency::Usd];

/// Evita que un texto rompa las columnas o que la planilla lo ejecute como fórmula.
fn field(text: &str) -> String {
    let risky = text.starts_with(['=', '+', '-', '@']);
    let text = if risky { format!("'{text}") } else { text.to_string() };
    if text.contains([';', '"', '\n']) {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text
    }
}

/// CSV con `;`, como lo espera una planilla configurada en español. Sin `only`, incluye todas las cuentas.
pub fn csv(book: &Book, only: Option<u32>, today: Date) -> String {
    let mut out =
        String::from("\u{feff}Cuenta;Fecha;Fecha estimada;Moneda;Tipo;Importe;Saldo;Medio;Categoría;Detalle\r\n");
    for account in book.accounts.iter().filter(|a| only.is_none_or(|id| a.id == id)) {
        let own = account.kind == AccountKind::Own;
        for currency in CURRENCIES {
            let code = if currency == Currency::Ars { "ARS" } else { "USD" };
            for line in ledger(account, currency, &book.rates, today).lines {
                let row = match line {
                    Line::Move { item, balance } => [
                        field(&account.name),
                        item.date.local(),
                        if item.approx { "Sí" } else { "" }.into(),
                        code.into(),
                        kind_name(item.kind, own).into(),
                        money::plain(item.amount),
                        money::plain(balance),
                        match item.method {
                            Some(Method::Cash) => "Efectivo",
                            Some(Method::Transfer) => "Transferencia",
                            None => "",
                        }
                        .into(),
                        field(&item.category),
                        field(&item.note),
                    ],
                    Line::Inflation { date, month, rate, amount, balance, .. } => [
                        field(&account.name),
                        date.local(),
                        String::new(),
                        code.into(),
                        "Inflación".into(),
                        money::plain(amount),
                        money::plain(balance),
                        String::new(),
                        String::new(),
                        format!("{} {}: {} %", month.name(), month.year, money::plain(rate.into())),
                    ],
                };
                out.push_str(&row.join(";"));
                out.push_str("\r\n");
            }
        }
    }
    out
}

/// Texto corto para mandarle a la otra persona.
pub fn share(book: &Book, account: &Account, today: Date) -> String {
    let mut out = format!("{} · resumen al {}\n", account.name, today.local());
    for currency in CURRENCIES {
        let view = ledger(account, currency, &book.rates, today);
        if !view.lines.is_empty() {
            share_currency(&mut out, account, &view);
        }
    }
    out.trim_end().to_string()
}

fn share_currency(out: &mut String, account: &Account, view: &Ledger) {
    const RECENT: usize = 5;
    let currency = view.currency;
    let own = account.kind == AccountKind::Own;
    let title = if currency == Currency::Ars { "Pesos" } else { "Dólares" };
    out.push_str(&format!("\n{title}\nSaldo: {}\n", money::format(view.balance, currency)));
    let (added, returned) = if own { ("Ingresos", "Retiros") } else { ("Prestado", "Devuelto") };
    out.push_str(&format!("{added}: {}\n", money::format(view.added, currency)));
    out.push_str(&format!("{returned}: {}\n", money::format(view.returned, currency)));
    if view.inflation != 0 {
        out.push_str(&format!("Inflación: {}\n", money::format(view.inflation, currency)));
    }
    let moves: Vec<_> = view
        .lines
        .iter()
        .rev()
        .filter_map(|line| if let Line::Move { item, .. } = line { Some(item) } else { None })
        .take(RECENT)
        .collect();
    out.push_str("Últimos movimientos:\n");
    for item in moves {
        let detail = [item.note.as_str(), item.category.as_str(), kind_name(item.kind, own)];
        let detail = detail.into_iter().find(|text| !text.is_empty()).unwrap_or_default();
        let about = if item.approx { "~" } else { "" };
        out.push_str(&format!("- {about}{} {} {detail}\n", item.date.local(), money::format(item.amount, currency)));
    }
}
