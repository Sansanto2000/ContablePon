//! Lo que se guarda en el archivo del usuario.

use crate::date::{Date, Month};
use crate::money;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

/// Versión del formato. Subirla solo si un archivo nuevo deja de poder leerse con una app anterior.
pub const VERSION: u32 = 1;
const APP: &str = "ContablePon";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Currency {
    Ars,
    Usd,
}

/// Qué pasó. Define el signo del movimiento.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// Presté o pagué algo por la otra persona: el saldo sube.
    Loan,
    /// Me devolvieron: el saldo baja.
    Repayment,
    /// Corrección, con el signo que haga falta.
    Adjust,
    /// Lo que ya había al empezar a registrar.
    Opening,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Method {
    Cash,
    Transfer,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AccountKind {
    /// Una persona o un proyecto que me debe (o al que le debo).
    #[default]
    Loan,
    /// Plata propia. No suma en «te deben».
    Own,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Move {
    pub id: u32,
    pub date: Date,
    /// La fecha se dedujo, no se conoce.
    #[serde(default, skip_serializing_if = "is_false")]
    pub approx: bool,
    pub currency: Currency,
    pub kind: Kind,
    /// Centavos. Positivo si aumenta lo que me deben.
    pub amount: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub method: Option<Method>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub category: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub note: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Account {
    pub id: u32,
    pub name: String,
    #[serde(default)]
    pub kind: AccountKind,
    /// Si el saldo en pesos se actualiza por inflación.
    #[serde(default)]
    pub indexed: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub archived: bool,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub note: String,
    /// Ordenados por fecha; a igual fecha, por orden de carga.
    #[serde(default)]
    pub moves: Vec<Move>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// Serie de INDEC en datos.gob.ar.
    Indec,
    /// De versiones anteriores, que completaban el último mes con ArgentinaDatos. Se descarta al abrir.
    #[serde(rename = "backup")]
    Unofficial,
    /// Cargada por el usuario: nunca se pisa.
    Manual,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rate {
    /// Centésimos de punto: `220` = 2,2 %.
    pub value: i32,
    pub source: Source,
}

pub type Rates = BTreeMap<Month, Rate>;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Book {
    pub app: String,
    pub version: u32,
    #[serde(default)]
    pub accounts: Vec<Account>,
    /// Inflación mensual.
    #[serde(default)]
    pub rates: Rates,
}

fn is_false(value: &bool) -> bool {
    !value
}

impl Default for Book {
    fn default() -> Self {
        Self { app: APP.into(), version: VERSION, accounts: Vec::new(), rates: Rates::new() }
    }
}

impl Account {
    pub fn new(id: u32, name: String, kind: AccountKind) -> Self {
        let indexed = kind == AccountKind::Loan;
        Self { id, name, kind, indexed, archived: false, note: String::new(), moves: Vec::new() }
    }

    /// Inserta respetando el orden por fecha, después de los del mismo día.
    pub fn insert(&mut self, item: Move) {
        let at = self.moves.partition_point(|m| m.date <= item.date);
        self.moves.insert(at, item);
    }
}

impl Book {
    pub fn from_json(text: &str) -> Result<Self, String> {
        #[derive(Deserialize)]
        struct Header {
            app: String,
            version: u32,
        }
        let not_ours = "El archivo no es de ContablePon o está dañado.";
        let header: Header = serde_json::from_str(text).map_err(|_| not_ours)?;
        if header.app != APP {
            return Err(not_ours.into());
        }
        if header.version > VERSION {
            return Err("El archivo es de una versión más nueva de ContablePon. Actualizá la app para abrirlo.".into());
        }
        let mut book: Self = serde_json::from_str(text).map_err(|e| format!("El archivo está dañado: {e}"))?;
        book.version = VERSION;
        book.rates.retain(|_, rate| rate.source != Source::Unofficial);
        book.check()?;
        for account in &mut book.accounts {
            account.moves.sort_by_key(|m| m.date);
        }
        Ok(book)
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string_pretty(self).expect("el libro siempre se puede serializar")
    }

    fn check(&self) -> Result<(), String> {
        let (mut accounts, mut moves) = (HashSet::new(), HashSet::new());
        for account in &self.accounts {
            if !accounts.insert(account.id) {
                return Err(format!("El archivo está dañado: la cuenta {} está repetida.", account.id));
            }
            for item in &account.moves {
                if !moves.insert(item.id) {
                    return Err(format!("El archivo está dañado: el movimiento {} está repetido.", item.id));
                }
                if item.amount.unsigned_abs() > money::MAX.unsigned_abs() {
                    return Err(format!("El archivo está dañado: importe fuera de rango en «{}».", account.name));
                }
            }
        }
        Ok(())
    }

    pub fn account(&self, id: u32) -> Option<&Account> {
        self.accounts.iter().find(|a| a.id == id)
    }

    pub fn account_mut(&mut self, id: u32) -> Option<&mut Account> {
        self.accounts.iter_mut().find(|a| a.id == id)
    }

    pub fn next_account_id(&self) -> u32 {
        self.accounts.iter().map(|a| a.id).max().unwrap_or(0) + 1
    }

    pub fn next_move_id(&self) -> u32 {
        self.accounts.iter().flat_map(|a| &a.moves).map(|m| m.id).max().unwrap_or(0) + 1
    }

    /// Categorías en uso, de la más a la menos frecuente.
    pub fn categories(&self) -> Vec<(String, usize)> {
        let mut count = BTreeMap::<&str, usize>::new();
        for item in self.accounts.iter().flat_map(|a| &a.moves).filter(|m| !m.category.is_empty()) {
            *count.entry(&item.category).or_default() += 1;
        }
        let mut list: Vec<_> = count.into_iter().map(|(name, n)| (name.to_string(), n)).collect();
        list.sort_by_key(|(_, uses)| std::cmp::Reverse(*uses));
        list
    }
}
