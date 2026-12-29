//! Lectura de la planilla de préstamos (`.xlsx`): una hoja por persona y moneda,
//! con columnas Fecha, Actual, Cambio, Razón y Notas, y una hoja «Inflación».
//!
//! Además de los movimientos informa los errores que encuentra, sin tocar la planilla.

use crate::date::{Date, Month};
use crate::ledger::ledger;
use crate::model::{Account, AccountKind, Book, Currency, Kind, Method, Move, Rate, Rates, Source};
use crate::money;
use calamine::{Data, Range, Reader, Xlsx};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::io::Cursor;

#[derive(Debug, Serialize)]
pub struct Issue {
    pub sheet: String,
    pub cell: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub found: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected: Option<String>,
}

#[derive(Debug)]
pub struct Sheet {
    pub title: String,
    pub name: String,
    pub currency: Currency,
    pub kind: AccountKind,
    pub archived: bool,
    pub moves: Vec<Move>,
    /// Saldo al que llega la planilla sumando todos sus cambios.
    pub balance: i64,
    /// Meses cuya inflación está cargada como fila.
    applied: HashSet<Month>,
}

#[derive(Debug, Default)]
pub struct Import {
    pub sheets: Vec<Sheet>,
    pub issues: Vec<Issue>,
    /// Índices de la planilla, con la celda de la que salieron.
    rates: Vec<(Month, i32, String)>,
}

#[derive(Debug, Serialize)]
pub struct SheetPreview<'a> {
    pub title: &'a str,
    pub name: &'a str,
    pub currency: Currency,
    pub kind: AccountKind,
    pub archived: bool,
    pub moves: usize,
    pub sheet_balance: i64,
    pub app_balance: i64,
}

#[derive(Debug, Deserialize)]
pub struct Choice {
    pub title: String,
    /// Cuenta de destino. Si ya existe, se reemplazan sus movimientos en esa moneda.
    pub name: String,
}

struct Columns {
    date: u32,
    balance: u32,
    change: u32,
    reason: Option<u32>,
    note: Option<u32>,
}

type RateCells = Vec<((u32, u32), Month)>;

pub fn read(bytes: &[u8]) -> Result<Import, String> {
    let mut book: Xlsx<_> =
        Xlsx::new(Cursor::new(bytes)).map_err(|_| "No pude leer el archivo. Tiene que ser una planilla .xlsx.")?;
    let titles = book.sheet_names();
    let mut out = Import::default();
    let mut cells = RateCells::new();

    for title in &titles {
        if fold(title) == "inflacion" {
            if let Ok(values) = book.worksheet_range(title) {
                cells = read_rates(&values, &mut out.rates);
            }
        }
    }
    for title in &titles {
        let Ok(values) = book.worksheet_range(title) else { continue };
        let Some(columns) = find_columns(&values) else { continue };
        let formulas = book.worksheet_formula(title).unwrap_or_default();
        let sheet = read_sheet(title, &values, &formulas, &columns, &cells, &mut out.issues);
        out.sheets.push(sheet);
    }
    if out.sheets.is_empty() {
        return Err("No encontré hojas con columnas «Actual» y «Cambio».".into());
    }
    Ok(out)
}

impl Import {
    /// Índices del libro completados con los de la planilla donde falten.
    fn rates(&self, book: &Book) -> Rates {
        let mut rates = book.rates.clone();
        for (month, value, _) in &self.rates {
            rates.entry(*month).or_insert(Rate { value: *value, source: Source::Backup });
        }
        rates
    }

    pub fn preview(&self, book: &Book, today: Date) -> Vec<SheetPreview<'_>> {
        let rates = self.rates(book);
        self.sheets
            .iter()
            .map(|sheet| {
                let mut account = Account::new(0, String::new(), sheet.kind);
                account.moves.clone_from(&sheet.moves);
                SheetPreview {
                    title: &sheet.title,
                    name: &sheet.name,
                    currency: sheet.currency,
                    kind: sheet.kind,
                    archived: sheet.archived,
                    moves: sheet.moves.len(),
                    sheet_balance: sheet.balance,
                    app_balance: ledger(&account, sheet.currency, &rates, today).balance,
                }
            })
            .collect()
    }

    /// Todos los errores: los de cada hoja más los que surgen de comparar con los índices del libro.
    pub fn issues(&self, book: &Book, today: Date) -> Vec<Issue> {
        let mut out = Vec::new();
        for (month, value, cell) in &self.rates {
            if let Some(rate) = book.rates.get(month).filter(|r| r.source != Source::Backup || r.value != *value) {
                if rate.value != *value {
                    out.push(Issue {
                        sheet: "Inflación".into(),
                        cell: cell.clone(),
                        message: format!(
                            "El índice de {} de {} no coincide con el publicado.",
                            month.name(),
                            month.year
                        ),
                        found: Some(rate_text(*value)),
                        expected: Some(rate_text(rate.value)),
                    });
                }
            }
        }
        for issue in &self.issues {
            out.push(Issue {
                sheet: issue.sheet.clone(),
                cell: issue.cell.clone(),
                message: issue.message.clone(),
                found: issue.found.clone(),
                expected: issue.expected.clone(),
            });
        }
        let rates = self.rates(book);
        for sheet in self.sheets.iter().filter(|s| s.currency == Currency::Ars && s.kind == AccountKind::Loan) {
            let Some(first) = sheet.moves.first() else { continue };
            let missing: Vec<String> = rates
                .keys()
                .filter(|m| **m >= first.date.month() && m.next().first_day() <= today && !sheet.applied.contains(m))
                .map(|m| format!("{} {}", m.name(), m.year))
                .collect();
            if !missing.is_empty() {
                out.push(Issue {
                    sheet: sheet.title.clone(),
                    cell: String::new(),
                    message: format!("Falta aplicar la inflación de {}.", missing.join(", ")),
                    found: None,
                    expected: None,
                });
            }
        }
        out
    }

    pub fn apply(&self, book: &mut Book, choices: &[Choice]) -> Result<(), String> {
        book.rates = self.rates(book);
        let mut cleared = HashSet::new();
        for choice in choices {
            let sheet =
                self.sheets.iter().find(|s| s.title == choice.title).ok_or("Esa hoja no está en la planilla.")?;
            let name = choice.name.trim();
            if name.is_empty() {
                return Err(format!("Falta el nombre de la cuenta para la hoja «{}».", sheet.title));
            }
            let first_id = book.next_move_id();
            let at = match book.accounts.iter().position(|a| a.name.to_lowercase() == name.to_lowercase()) {
                Some(at) => at,
                None => {
                    let mut account = Account::new(book.next_account_id(), name.to_string(), sheet.kind);
                    account.archived = sheet.archived;
                    book.accounts.push(account);
                    book.accounts.len() - 1
                }
            };
            let account = &mut book.accounts[at];
            if cleared.insert((account.id, sheet.currency == Currency::Usd)) {
                account.moves.retain(|m| m.currency != sheet.currency);
            }
            for (id, item) in (first_id..).zip(&sheet.moves) {
                account.insert(Move { id, ..item.clone() });
            }
        }
        Ok(())
    }
}

/// Minúsculas y sin tildes, para comparar títulos.
fn fold(text: &str) -> String {
    text.trim()
        .to_lowercase()
        .chars()
        .map(|c| match c {
            'á' => 'a',
            'é' => 'e',
            'í' => 'i',
            'ó' => 'o',
            'ú' => 'u',
            c => c,
        })
        .collect()
}

fn text_at(values: &Range<Data>, row: u32, col: u32) -> String {
    match values.get_value((row, col)) {
        Some(Data::String(s)) => s.split_whitespace().collect::<Vec<_>>().join(" "),
        _ => String::new(),
    }
}

fn number_at(values: &Range<Data>, row: u32, col: u32) -> Option<f64> {
    match values.get_value((row, col))? {
        Data::Float(v) => Some(*v),
        Data::Int(v) => Some(*v as f64),
        _ => None,
    }
}

fn date_at(values: &Range<Data>, row: u32, col: u32) -> Option<Date> {
    match values.get_value((row, col))? {
        Data::DateTime(v) => from_serial(v.as_f64()),
        Data::Float(v) => from_serial(*v),
        Data::DateTimeIso(s) => s.get(..10)?.parse().ok(),
        Data::String(s) => {
            let mut parts = s.trim().split('/');
            let (day, month, year) = (parts.next()?, parts.next()?, parts.next()?);
            Date::new(year.parse().ok()?, month.parse().ok()?, day.parse().ok()?)
        }
        _ => None,
    }
}

/// Días desde el 30/12/1899, la cuenta que usan las planillas.
fn from_serial(serial: f64) -> Option<Date> {
    if !(1.0..400_000.0).contains(&serial) {
        return None;
    }
    let mut days = serial as i64 - 2; // El 1/1/1900 es el día 2.
    let mut month = Month::new(1900, 1)?;
    while days >= i64::from(month.days()) {
        days -= i64::from(month.days());
        month = month.next();
    }
    Date::new(month.year, month.month, u8::try_from(days + 1).ok()?)
}

fn cell_name(row: u32, col: u32) -> String {
    format!("{}{}", char::from(b'A' + (col % 26) as u8), row + 1)
}

/// Separa las referencias de una fórmula simple: `B85+C85` o `B86*'Inflación'!D3`.
fn references(formula: &str) -> Vec<(u32, u32)> {
    formula
        .split(['+', '*'])
        .filter_map(|part| {
            let part = part.rsplit('!').next()?.trim().replace('$', "");
            let mut chars = part.chars();
            let col = chars.next().filter(char::is_ascii_uppercase)? as u32 - 'A' as u32;
            let row: u32 = chars.as_str().parse().ok()?;
            Some((row.checked_sub(1)?, col))
        })
        .collect()
}

fn rate_text(value: i32) -> String {
    format!("{} %", money::plain(i64::from(value)).trim_end_matches('0').trim_end_matches(','))
}

fn cents(value: f64) -> i64 {
    (value * 100.0).round() as i64
}

fn read_rates(values: &Range<Data>, rates: &mut Vec<(Month, i32, String)>) -> RateCells {
    let mut cells = RateCells::new();
    let Some((rows, cols)) = values.end() else { return cells };
    let year_at = |row, col| number_at(values, row, col).filter(|y| (1990.0..2999.0).contains(y));
    let Some(header) = (0..=rows).find(|row| (0..=cols).any(|col| year_at(*row, col).is_some())) else {
        return cells;
    };
    for row in header + 1..=rows {
        let name = fold(&text_at(values, row, 0));
        let Some(number) = (1..=12).find(|m| Month { year: 2000, month: *m }.name() == name) else { continue };
        for col in 1..=cols {
            let Some(month) = year_at(header, col).and_then(|year| Month::new(year as u16, number)) else { continue };
            cells.push(((row, col), month));
            // Un 0 es un mes que todavía no se cargó.
            if let Some(value) = number_at(values, row, col).filter(|v| *v != 0.0) {
                rates.push((month, (value * 10_000.0).round() as i32, cell_name(row, col)));
            }
        }
    }
    cells
}

fn find_columns(values: &Range<Data>) -> Option<Columns> {
    let last = values.end()?.1;
    let find = |name: &str| (0..=last).find(|col| fold(&text_at(values, 0, *col)) == name);
    let balance = find("actual")?;
    Some(Columns {
        date: find("fecha").unwrap_or(0),
        balance,
        change: find("cambio")?,
        reason: find("razon"),
        note: find("notas"),
    })
}

/// `X Nombre (dolares)` → nombre, moneda y si está archivada.
fn read_title(title: &str) -> (String, Currency, bool) {
    let mut name = title.trim();
    let mut currency = Currency::Ars;
    if let Some(open) = name.rfind('(') {
        if fold(&name[open..]).starts_with("(dolar") {
            currency = Currency::Usd;
            name = name[..open].trim();
        }
    }
    let active = name.strip_prefix("[X]").or_else(|| name.strip_prefix("X "));
    (active.unwrap_or(name).trim().to_string(), currency, active.is_some())
}

/// Separa la «Razón» en tipo, medio y categoría.
fn read_reason(reason: &str, amount: i64) -> (Kind, Option<Method>, String) {
    let by_sign = if amount < 0 { Kind::Repayment } else { Kind::Loan };
    match fold(reason).as_str() {
        "base" => (Kind::Opening, None, String::new()),
        "ajuste" => (Kind::Adjust, None, String::new()),
        "transferencia" => (by_sign, Some(Method::Transfer), String::new()),
        "efectivo" => (by_sign, Some(Method::Cash), String::new()),
        "" | "-" | "saldar" | "devolucion" => (by_sign, None, String::new()),
        "tecnologia" => (by_sign, None, "Tecnología".into()),
        "mercancia" => (by_sign, None, "Mercancía".into()),
        "servicio" => (by_sign, None, "Servicios".into()),
        "impuesto" => (by_sign, None, "Impuestos".into()),
        _ => (by_sign, None, reason.to_string()),
    }
}

fn read_sheet(
    title: &str,
    values: &Range<Data>,
    formulas: &Range<String>,
    columns: &Columns,
    rate_cells: &RateCells,
    issues: &mut Vec<Issue>,
) -> Sheet {
    let (name, currency, archived) = read_title(title);
    let kind = if fold(&name).starts_with("registro interno") { AccountKind::Own } else { AccountKind::Loan };
    let mut sheet = Sheet {
        title: title.to_string(),
        name,
        currency,
        kind,
        archived,
        moves: Vec::new(),
        balance: 0,
        applied: HashSet::new(),
    };
    let last_row = values.end().map_or(0, |end| end.0);
    let rows = 1..=last_row;
    let next_date = |from: u32| (from..=last_row).find_map(|row| date_at(values, row, columns.date));
    let mut report = |row: u32, col: u32, message: String, found: Option<i64>, expected: Option<i64>| {
        let text = |v: Option<i64>| v.map(|v| money::format(v, currency));
        issues.push(Issue {
            sheet: title.to_string(),
            cell: cell_name(row, col),
            message,
            found: text(found),
            expected: text(expected),
        });
    };

    let mut total = 0.0;
    let mut previous: Option<Date> = None;
    let mut undated = Vec::new();
    for row in rows {
        let change = number_at(values, row, columns.change);
        let formula_at = |col| formulas.get_value((row, col)).map_or("", String::as_str);

        let refs = references(formula_at(columns.balance));
        if let Some((wrong, col)) = refs.iter().find(|(r, _)| *r + 1 != row) {
            let message = format!("El saldo se calcula desde {} en vez de la fila {}.", cell_name(*wrong, *col), row);
            report(
                row,
                columns.balance,
                message,
                number_at(values, row, columns.balance).map(cents),
                Some(cents(total)),
            );
        }

        let Some(change) = change else {
            let text = text_at(values, row, columns.change);
            if !text.is_empty() {
                report(
                    row,
                    columns.change,
                    format!("El importe «{text}» es texto, no un número: no se importa."),
                    None,
                    None,
                );
            }
            continue;
        };
        total += change;
        let amount = cents(change);
        let written = date_at(values, row, columns.date);
        let reason = columns.reason.map(|col| text_at(values, row, col)).unwrap_or_default();

        if fold(&reason) == "inflacion" {
            let refs = references(formula_at(columns.change));
            let base = refs.first().filter(|(_, col)| *col == columns.balance);
            if let Some(&(wrong, col)) = base.filter(|(r, _)| *r != row) {
                let right = number_at(values, row, columns.balance).unwrap_or_default();
                let used = number_at(values, wrong, col).filter(|v| *v != 0.0);
                report(
                    row,
                    columns.change,
                    format!(
                        "La inflación se calcula sobre {} en vez de {}.",
                        cell_name(wrong, col),
                        cell_name(row, col)
                    ),
                    Some(amount),
                    used.map(|used| cents(change / used * right)),
                );
            }
            let used = refs.get(1).and_then(|cell| rate_cells.iter().find(|(c, _)| c == cell)).map(|(_, month)| *month);
            if let Some(month) = used {
                sheet.applied.insert(month);
                if written.is_some_and(|date| month.next() != date.month()) {
                    let message =
                        format!("Usa el índice de {} {}, que no es el del mes anterior.", month.name(), month.year);
                    report(row, columns.change, message, None, None);
                }
            }
            previous = written.or(previous);
            continue;
        }
        if (change * 100.0 - amount as f64).abs() > 1e-4 {
            let message = "El importe tiene más de dos decimales: se importa redondeado al centavo.".into();
            report(row, columns.change, message, None, None);
        }
        if amount == 0 {
            continue;
        }
        if let (Some(date), Some(before)) = (written, previous) {
            if date < before {
                let message = format!(
                    "La fecha {} está cargada después del {}: no recibió la inflación que le tocaba.",
                    date.local(),
                    before.local()
                );
                report(row, columns.date, message, None, None);
            }
        }
        // Sin fecha: la del renglón anterior o, al principio, la del siguiente que la tenga.
        let Some(date) = written.or(previous).or_else(|| next_date(row)) else {
            report(row, columns.date, "Ninguna fila de la hoja tiene fecha: no se importa.".into(), Some(amount), None);
            continue;
        };
        previous = written.or(previous);
        if written.is_none() {
            undated.push(row + 1);
        }

        let (kind, method, category) = read_reason(&reason, amount);
        let note = columns.note.map(|col| text_at(values, row, col)).unwrap_or_default();
        sheet.moves.push(Move {
            id: 0,
            date,
            approx: written.is_none(),
            currency,
            kind,
            amount,
            method,
            category,
            note,
        });
    }
    if let (Some(first), Some(last)) = (undated.first(), undated.last()) {
        let which = if first == last {
            format!("La fila {first}")
        } else {
            format!("{} filas, entre la {first} y la {last},", undated.len())
        };
        let verb = if first == last { "no tiene" } else { "no tienen" };
        report(
            first - 1,
            columns.date,
            format!("{which} {verb} fecha. Uso la del renglón vecino, marcada como estimada."),
            None,
            None,
        );
    }
    sheet.balance = cents(total);
    sheet.moves.sort_by_key(|m| m.date);
    sheet
}
