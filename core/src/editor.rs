//! Cambios sobre el libro, con deshacer y rehacer.

use crate::date::{Date, Month};
use crate::inflation::{self, Published};
use crate::model::{Account, AccountKind, Book, Currency, Kind, Method, Move, Rate, Source};
use crate::money;
use serde::{Deserialize, Serialize};

const HISTORY: usize = 100;

/// Un error que la interfaz puede mostrar junto al campo que lo causó.
#[derive(Debug, PartialEq, Serialize)]
pub struct Problem {
    pub error: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<&'static str>,
}

impl Problem {
    pub fn at(field: &'static str, error: impl Into<String>) -> Self {
        Self { error: error.into(), field: Some(field) }
    }
}

impl<T: Into<String>> From<T> for Problem {
    fn from(error: T) -> Self {
        Self { error: error.into(), field: None }
    }
}

#[derive(Debug, Deserialize)]
pub struct MoveInput {
    pub date: String,
    pub currency: Currency,
    pub kind: Kind,
    /// Tal como lo escribió el usuario.
    pub amount: String,
    #[serde(default)]
    pub approx: bool,
    #[serde(default)]
    pub method: Option<Method>,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Deserialize)]
pub struct AccountInput {
    pub name: String,
    #[serde(default)]
    pub kind: AccountKind,
    pub indexed: bool,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "do", rename_all = "snake_case")]
pub enum Command {
    AddAccount {
        input: AccountInput,
    },
    UpdateAccount {
        id: u32,
        input: AccountInput,
    },
    ArchiveAccount {
        id: u32,
        archived: bool,
    },
    DeleteAccount {
        id: u32,
    },
    AddMove {
        account: u32,
        input: MoveInput,
    },
    /// Edita un movimiento y, si `account` es otra cuenta, lo pasa a esa.
    UpdateMove {
        id: u32,
        account: u32,
        input: MoveInput,
    },
    DeleteMove {
        id: u32,
    },
    /// `value` vacío quita el índice cargado a mano.
    SetRate {
        month: Month,
        value: String,
    },
    RenameCategory {
        from: String,
        to: String,
    },
    Undo,
    Redo,
}

#[derive(Default)]
pub struct Editor {
    pub book: Book,
    undo: Vec<Book>,
    redo: Vec<Book>,
}

fn clean(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn build_move(id: u32, input: &MoveInput, today: Date) -> Result<Move, Problem> {
    let date: Date = input.date.parse().map_err(|_| Problem::at("date", "Elegí una fecha válida."))?;
    if date > today {
        return Err(Problem::at("date", "La fecha todavía no llegó."));
    }
    let amount = money::parse(&input.amount).map_err(|e| Problem::at("amount", e))?;
    if amount == 0 {
        return Err(Problem::at("amount", "El importe no puede ser cero."));
    }
    let amount = match input.kind {
        Kind::Loan | Kind::Repayment if amount < 0 => {
            return Err(Problem::at("amount", "Escribí el importe sin signo: lo define el tipo."));
        }
        Kind::Repayment => -amount,
        _ => amount,
    };
    Ok(Move {
        id,
        date,
        approx: input.approx,
        currency: input.currency,
        kind: input.kind,
        amount,
        method: input.method,
        category: clean(&input.category),
        note: clean(&input.note),
    })
}

impl Editor {
    pub fn open(book: Book) -> Self {
        Self { book, ..Self::default() }
    }

    pub fn can_undo(&self) -> bool {
        !self.undo.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.redo.is_empty()
    }

    /// Ejecuta un cambio. Si falla, el libro queda como estaba.
    /// Devuelve el id de lo que se creó, si corresponde.
    pub fn apply(&mut self, command: Command, today: Date) -> Result<Option<u32>, Problem> {
        match command {
            Command::Undo => {
                if let Some(previous) = self.undo.pop() {
                    self.redo.push(std::mem::replace(&mut self.book, previous));
                }
                Ok(None)
            }
            Command::Redo => {
                if let Some(next) = self.redo.pop() {
                    self.undo.push(std::mem::replace(&mut self.book, next));
                }
                Ok(None)
            }
            command => self.edit(|book| change(book, command, today)),
        }
    }

    /// Aplica `change` sobre una copia y la registra para poder deshacer.
    pub fn edit<T>(&mut self, change: impl FnOnce(&mut Book) -> Result<T, Problem>) -> Result<T, Problem> {
        let mut next = self.book.clone();
        let result = change(&mut next)?;
        if next != self.book {
            self.undo.push(std::mem::replace(&mut self.book, next));
            self.redo.clear();
            if self.undo.len() > HISTORY {
                self.undo.remove(0);
            }
        }
        Ok(result)
    }

    /// Los índices descargados no son un cambio del usuario: valen también al deshacer.
    pub fn merge_rates(&mut self, official: &Published, backup: &Published) -> usize {
        for book in self.undo.iter_mut().chain(&mut self.redo) {
            inflation::merge(&mut book.rates, official, backup);
        }
        inflation::merge(&mut self.book.rates, official, backup)
    }
}

fn change(book: &mut Book, command: Command, today: Date) -> Result<Option<u32>, Problem> {
    const NO_ACCOUNT: &str = "Esa cuenta ya no existe.";
    const NO_MOVE: &str = "Ese movimiento ya no existe.";
    match command {
        Command::AddAccount { input } => {
            let id = book.next_account_id();
            let name = account_name(book, &input.name, id)?;
            let mut account = Account::new(id, name, input.kind);
            account.indexed = input.indexed;
            account.note = clean(&input.note);
            book.accounts.push(account);
            return Ok(Some(id));
        }
        Command::UpdateAccount { id, input } => {
            let name = account_name(book, &input.name, id)?;
            let account = book.account_mut(id).ok_or(NO_ACCOUNT)?;
            account.name = name;
            account.kind = input.kind;
            account.indexed = input.indexed;
            account.archived = input.archived;
            account.note = clean(&input.note);
        }
        Command::ArchiveAccount { id, archived } => {
            book.account_mut(id).ok_or(NO_ACCOUNT)?.archived = archived;
        }
        Command::DeleteAccount { id } => book.accounts.retain(|a| a.id != id),
        Command::AddMove { account, input } => {
            let item = build_move(book.next_move_id(), &input, today)?;
            let id = item.id;
            book.account_mut(account).ok_or_else(|| Problem::at("account", "Elegí una cuenta."))?.insert(item);
            return Ok(Some(id));
        }
        Command::UpdateMove { id, account, input } => {
            let item = build_move(id, &input, today)?;
            let (from, at) = find_move(book, id).ok_or(NO_MOVE)?;
            let to = book.accounts.iter().position(|a| a.id == account).ok_or(NO_ACCOUNT)?;
            let old = &mut book.accounts[from].moves[at];
            if from == to && old.date == item.date {
                *old = item; // Conserva su lugar entre los del mismo día.
            } else {
                book.accounts[from].moves.remove(at);
                book.accounts[to].insert(item);
            }
        }
        Command::DeleteMove { id } => {
            let (account, at) = find_move(book, id).ok_or(NO_MOVE)?;
            book.accounts[account].moves.remove(at);
        }
        Command::SetRate { month, value } => {
            if month >= today.month() {
                return Err(Problem::at("month", "Ese mes todavía no terminó."));
            }
            if value.trim().is_empty() {
                book.rates.retain(|key, rate| *key != month || rate.source != Source::Manual);
            } else {
                let value = parse_rate(&value).map_err(|e| Problem::at("value", e))?;
                book.rates.insert(month, Rate { value, source: Source::Manual });
            }
        }
        Command::RenameCategory { from, to } => {
            let to = clean(&to);
            for item in book.accounts.iter_mut().flat_map(|a| &mut a.moves).filter(|m| m.category == from) {
                item.category.clone_from(&to);
            }
        }
        Command::Undo | Command::Redo => unreachable!("se resuelven en Editor::apply"),
    }
    Ok(None)
}

fn account_name(book: &Book, name: &str, id: u32) -> Result<String, Problem> {
    let name = clean(name);
    if name.is_empty() {
        return Err(Problem::at("name", "Poné un nombre para la cuenta."));
    }
    let repeated = book.accounts.iter().any(|a| a.id != id && a.name.to_lowercase() == name.to_lowercase());
    if repeated {
        return Err(Problem::at("name", format!("Ya hay una cuenta «{name}».")));
    }
    Ok(name)
}

fn find_move(book: &Book, id: u32) -> Option<(usize, usize)> {
    book.accounts
        .iter()
        .enumerate()
        .find_map(|(account, a)| a.moves.iter().position(|m| m.id == id).map(|at| (account, at)))
}

/// `2,2`, `2.2` o `2,2 %` a centésimos de punto.
fn parse_rate(text: &str) -> Result<i32, String> {
    let bad = "Escribí un porcentaje, por ejemplo 2,2.";
    let text = text.replace('%', "").trim().replace(',', ".");
    let value: f64 = text.parse().map_err(|_| bad)?;
    if text.split_once('.').is_some_and(|(_, tail)| tail.len() > 2) {
        return Err("Usá hasta dos decimales, por ejemplo 2,25.".into()); // Redondear en silencio cambiaría el saldo.
    }
    if !value.is_finite() || value.abs() >= 1_000.0 {
        return Err(bad.into());
    }
    Ok((value * 100.0).round() as i32)
}
