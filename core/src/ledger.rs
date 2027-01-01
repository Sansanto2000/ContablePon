//! Saldos: los movimientos de una cuenta más la inflación que les corresponde.

use crate::date::{Date, Month};
use crate::model::{Account, AccountKind, Book, Currency, Kind, Move, Rates, Source};
use crate::money::Exact;
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Line<'a> {
    Move {
        #[serde(flatten)]
        item: &'a Move,
        balance: i64,
    },
    Inflation {
        /// Día en que se aplica: el 1 del mes siguiente al del índice.
        date: Date,
        month: Month,
        rate: i32,
        source: Source,
        amount: i64,
        balance: i64,
    },
}

#[derive(Debug, Serialize)]
pub struct Point {
    pub month: Month,
    pub balance: i64,
}

#[derive(Debug, Serialize)]
pub struct Ledger<'a> {
    pub currency: Currency,
    pub balance: i64,
    /// Suma de lo que hizo subir y bajar el saldo, sin contar inflación.
    pub added: i64,
    pub returned: i64,
    pub inflation: i64,
    pub lines: Vec<Line<'a>>,
    /// Saldo al cierre de cada mes, y el de hoy.
    pub history: Vec<Point>,
    /// Meses cuyo índice todavía no se conoce.
    pub pending: Vec<Month>,
}

/// El día 1 de cada mes se aplica el índice del mes anterior sobre el saldo de cierre,
/// de forma compuesta. Lo cargado ese mismo día 1 no se ajusta hasta el mes siguiente.
pub fn ledger<'a>(account: &'a Account, currency: Currency, rates: &Rates, today: Date) -> Ledger<'a> {
    let mut out = Ledger {
        currency,
        balance: 0,
        added: 0,
        returned: 0,
        inflation: 0,
        lines: Vec::new(),
        history: Vec::new(),
        pending: Vec::new(),
    };
    let mut exact = Exact::default();
    let mut moves = account.moves.iter().filter(|m| m.currency == currency).peekable();
    let Some(mut month) = moves.peek().map(|m| m.date.month()) else { return out };
    // Lo que se presta se ajusta siempre; los fondos propios, no.
    let indexed = account.kind == AccountKind::Loan && currency == Currency::Ars;
    let last = moves.clone().last().map_or(today, |m| m.date).max(today).month();

    loop {
        while let Some(item) = moves.next_if(|m| m.date.month() == month) {
            exact = exact.plus(item.amount);
            out.balance = exact.cents();
            if item.amount >= 0 {
                out.added = out.added.saturating_add(item.amount);
            } else {
                out.returned = out.returned.saturating_sub(item.amount);
            }
            out.lines.push(Line::Move { item, balance: out.balance });
        }
        out.history.push(Point { month, balance: out.balance });
        if month >= last {
            return out;
        }
        let next = month.next();
        if indexed && !exact.is_zero() && next.first_day() <= today {
            match rates.get(&month) {
                Some(rate) => {
                    exact = exact.grow(rate.value);
                    // Diferencia entre los saldos que se ven: así cada renglón suma justo.
                    let amount = exact.cents() - out.balance;
                    out.balance = exact.cents();
                    out.inflation = out.inflation.saturating_add(amount);
                    out.lines.push(Line::Inflation {
                        date: next.first_day(),
                        month,
                        rate: rate.value,
                        source: rate.source,
                        amount,
                        balance: out.balance,
                    });
                }
                None => out.pending.push(month),
            }
        }
        month = next;
    }
}

#[derive(Debug, Serialize)]
pub struct Summary<'a> {
    pub id: u32,
    pub name: &'a str,
    pub note: &'a str,
    pub kind: AccountKind,
    /// Saldada: tuvo movimientos y quedó en cero.
    pub archived: bool,
    /// Se declaró que usa dólares, o ya tiene movimientos en esa moneda.
    pub dollars: bool,
    pub ars: i64,
    pub usd: i64,
    pub has_ars: bool,
    pub has_usd: bool,
    pub moves: usize,
    pub last: Option<Date>,
    pub pending: Vec<Month>,
}

pub fn summary<'a>(account: &'a Account, rates: &Rates, today: Date) -> Summary<'a> {
    let ars = ledger(account, Currency::Ars, rates, today);
    let usd = ledger(account, Currency::Usd, rates, today);
    Summary {
        id: account.id,
        name: &account.name,
        note: &account.note,
        kind: account.kind,
        archived: !account.moves.is_empty() && ars.balance == 0 && usd.balance == 0,
        dollars: account.dollars || !usd.lines.is_empty(),
        ars: ars.balance,
        usd: usd.balance,
        has_ars: !ars.lines.is_empty(),
        has_usd: !usd.lines.is_empty(),
        moves: account.moves.len(),
        last: account.moves.last().map(|m| m.date),
        pending: ars.pending,
    }
}

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Totals {
    /// Lo que me deben.
    pub owed_ars: i64,
    pub owed_usd: i64,
    /// Lo que debo: cuentas con saldo negativo.
    pub owe_ars: i64,
    pub owe_usd: i64,
    pub own_ars: i64,
    pub own_usd: i64,
}

pub fn totals(summaries: &[Summary]) -> Totals {
    let mut out = Totals::default();
    for account in summaries {
        if account.kind == AccountKind::Own {
            out.own_ars += account.ars;
            out.own_usd += account.usd;
            continue;
        }
        out.owed_ars += account.ars.max(0);
        out.owe_ars -= account.ars.min(0);
        out.owed_usd += account.usd.max(0);
        out.owe_usd -= account.usd.min(0);
    }
    out
}

pub fn kind_name(kind: Kind, own: bool) -> &'static str {
    match (kind, own) {
        (Kind::Loan, false) => "Préstamo",
        (Kind::Repayment, false) => "Devolución",
        (Kind::Loan, true) => "Ingreso",
        (Kind::Repayment, true) => "Retiro",
        (Kind::Adjust, _) => "Ajuste",
        (Kind::Opening, _) => "Saldo inicial",
    }
}

pub fn summaries(book: &Book, today: Date) -> Vec<Summary<'_>> {
    book.accounts.iter().map(|a| summary(a, &book.rates, today)).collect()
}
