//! Núcleo de PonteContable. La interfaz web le habla con mensajes JSON.

pub mod date;
pub mod editor;
pub mod export;
pub mod import;
pub mod inflation;
pub mod ledger;
pub mod model;
pub mod money;

use date::Date;
use editor::{Command, Editor, Problem};
use import::{Choice, Import};
use inflation::Published;
use model::{Book, Currency};
use serde::Deserialize;
use serde_json::{json, Value};
use std::cell::RefCell;

#[derive(Default)]
pub struct App {
    editor: Editor,
    /// Planilla leída, a la espera de que el usuario confirme.
    import: Option<Import>,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum Request {
    New,
    Load {
        text: String,
    },
    /// Contenido del archivo a guardar.
    File,
    /// Totales y cuentas; con `account`, también su detalle.
    View {
        today: Date,
        account: Option<u32>,
    },
    Edit {
        today: Date,
        command: Command,
    },
    Rates {
        official: Published,
        backup: Published,
    },
    ParseAmount {
        text: String,
    },
    ImportPreview {
        today: Date,
    },
    ImportApply {
        choices: Vec<Choice>,
    },
    Csv {
        today: Date,
        account: Option<u32>,
    },
    Share {
        today: Date,
        account: u32,
    },
}

impl App {
    pub fn respond(&mut self, input: &str) -> Value {
        let result = serde_json::from_str::<Request>(input)
            .map_err(|e| Problem::from(e.to_string()))
            .and_then(|request| self.handle(request));
        result.unwrap_or_else(|problem| json!(problem))
    }

    fn handle(&mut self, request: Request) -> Result<Value, Problem> {
        let book = &self.editor.book;
        Ok(match request {
            Request::New => {
                *self = Self::default();
                json!({})
            }
            Request::Load { text } => {
                self.editor = Editor::open(Book::from_json(&text)?);
                json!({})
            }
            Request::File => json!({ "text": book.to_json() }),
            Request::View { today, account } => self.view(today, account),
            Request::Edit { today, command } => json!({ "id": self.editor.apply(command, today)? }),
            Request::Rates { official, backup } => json!({ "changed": self.editor.merge_rates(&official, &backup) }),
            Request::ParseAmount { text } => json!({ "amount": money::parse(&text)? }),
            Request::ImportPreview { today } => {
                let import = self.import.as_ref().ok_or("Primero elegí una planilla.")?;
                json!({ "sheets": import.preview(book, today), "issues": import.issues(book, today) })
            }
            Request::ImportApply { choices } => {
                let import = self.import.as_ref().ok_or("Primero elegí una planilla.")?;
                self.editor.edit(|book| Ok(import.apply(book, &choices)?))?;
                self.import = None;
                json!({})
            }
            Request::Csv { today, account } => json!({ "text": export::csv(book, account, today) }),
            Request::Share { today, account } => {
                let account = book.account(account).ok_or("Esa cuenta ya no existe.")?;
                json!({ "text": export::share(book, account, today) })
            }
        })
    }

    fn view(&self, today: Date, account: Option<u32>) -> Value {
        let book = &self.editor.book;
        let summaries = ledger::summaries(book, today);
        let detail = account.and_then(|id| book.account(id)).map(|account| {
            json!({
                "id": account.id,
                "ars": ledger::ledger(account, Currency::Ars, &book.rates, today),
                "usd": ledger::ledger(account, Currency::Usd, &book.rates, today),
            })
        });
        json!({
            "totals": ledger::totals(&summaries),
            "accounts": summaries,
            "detail": detail,
            "rates": book.rates,
            "categories": book.categories(),
            "canUndo": self.editor.can_undo(),
            "canRedo": self.editor.can_redo(),
        })
    }

    pub fn set_import(&mut self, result: Result<Import, String>) -> Value {
        match result {
            Ok(import) => {
                self.import = Some(import);
                json!({})
            }
            Err(error) => json!({ "error": error }),
        }
    }
}

thread_local! {
    static APP: RefCell<App> = RefCell::new(App::default());
}

/// Reserva `len` bytes para que JavaScript escriba el mensaje.
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}

unsafe fn take(ptr: *mut u8, len: usize) -> Box<[u8]> {
    unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)) }
}

fn give(value: &Value) -> u64 {
    let out = value.to_string().into_bytes().into_boxed_slice();
    let len = out.len() as u64;
    (Box::into_raw(out) as *mut u8 as u64) << 32 | len
}

/// Consume el mensaje escrito con `alloc` y devuelve `puntero << 32 | largo`.
///
/// # Safety
/// `ptr` y `len` deben venir de una llamada previa a `alloc`.
#[no_mangle]
pub unsafe extern "C" fn handle(ptr: *mut u8, len: usize) -> u64 {
    let input = unsafe { take(ptr, len) };
    APP.with(|app| give(&app.borrow_mut().respond(&String::from_utf8_lossy(&input))))
}

/// Como `handle`, pero lo que recibe son los bytes de una planilla `.xlsx`.
///
/// # Safety
/// `ptr` y `len` deben venir de una llamada previa a `alloc`.
#[no_mangle]
pub unsafe extern "C" fn read_sheet(ptr: *mut u8, len: usize) -> u64 {
    let input = unsafe { take(ptr, len) };
    // Se lee antes de tomar el estado: si una planilla dañada aborta la lectura, la app sigue usable.
    let result = import::read(&input);
    APP.with(|app| give(&app.borrow_mut().set_import(result)))
}

/// Libera una respuesta de `handle` o `read_sheet`.
///
/// # Safety
/// `ptr` y `len` deben venir de una respuesta, una sola vez.
#[no_mangle]
pub unsafe extern "C" fn release(ptr: *mut u8, len: usize) {
    drop(unsafe { take(ptr, len) });
}
