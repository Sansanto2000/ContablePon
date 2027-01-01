use pontecontable_core::date::{Date, Month};
use pontecontable_core::ledger::{ledger, Ledger, Line};
use pontecontable_core::model::{Book, Currency};
use pontecontable_core::money::{self, Exact};
use pontecontable_core::App;
use serde_json::{json, Value};

const TODAY: &str = "2026-06-15";

fn date(text: &str) -> Date {
    text.parse().unwrap()
}

fn ok(app: &mut App, request: Value) -> Value {
    let out = app.respond(&request.to_string());
    assert!(out.get("error").is_none(), "{request} → {out}");
    out
}

fn edit(app: &mut App, command: Value) -> Value {
    app.respond(&json!({ "op": "edit", "today": TODAY, "command": command }).to_string())
}

fn view(app: &mut App, account: u32) -> Value {
    ok(app, json!({ "op": "view", "today": TODAY, "account": account }))
}

fn input(day: &str, kind: &str, amount: &str) -> Value {
    json!({ "date": day, "currency": "ARS", "kind": kind, "amount": amount })
}

/// Una cuenta «Ana» con índices de enero a mayo de 2026.
fn app() -> App {
    let mut app = App::default();
    assert_eq!(edit(&mut app, json!({ "do": "add_account", "input": { "name": "Ana" } }))["id"], 1);
    let official = json!([["2026-01", 2.88], ["2026-02", 2.9], ["2026-03", 3.4], ["2026-04", 2.6], ["2026-05", 2.1]]);
    ok(&mut app, json!({ "op": "rates", "official": official, "backup": [] }));
    app
}

fn add(app: &mut App, day: &str, kind: &str, amount: &str) -> Value {
    edit(app, json!({ "do": "add_move", "account": 1, "input": input(day, kind, amount) }))
}

#[test]
fn reads_amounts_as_written_in_argentina() {
    let good = [
        ("1500", 150_000),
        ("1.500", 150_000),
        ("1.500,5", 150_050),
        ("1500.50", 150_050),
        ("1.5", 150),
        ("$ 1.234.567,89", 123_456_789),
        ("US$ 100", 10_000),
        ("u$s 20", 2_000),
        ("-300", -30_000),
        ("-US$ 3,00", -300),
        (",50", 50),
        ("0,07", 7),
    ];
    for (text, cents) in good {
        assert_eq!(money::parse(text), Ok(cents), "{text}");
    }
    for text in ["", "-", ",", ".", "abc", "1,234", "1.23.4", "1.2345", "1,2,3", "12.34,5", "9999999999999999", "1e5"] {
        assert!(money::parse(text).is_err(), "{text}");
    }
}

#[test]
fn writes_amounts() {
    assert_eq!(money::plain(123_456_789), "1.234.567,89");
    assert_eq!(money::plain(-5), "-0,05");
    assert_eq!(money::format(-100_000, Currency::Usd), "-US$ 1.000,00");
    for cents in [0, 7, -7, 99_999, 100_000, -123_456_789] {
        assert_eq!(money::parse(&money::format(cents, Currency::Usd)), Ok(cents));
    }
}

#[test]
fn rounds_percentages_symmetrically() {
    let grow = |cents, rate| Exact::default().plus(cents).grow(rate).cents();
    assert_eq!(grow(10_000, 220), 10_220);
    assert_eq!(grow(25, 200), 26); // 25,5 → 26
    assert_eq!(grow(-25, 200), -26);
    assert_eq!(grow(24, 200), 24);
}

/// Los valores esperados se calcularon aparte, con fracciones exactas.
#[test]
fn compounding_never_drifts() {
    let published = [
        2060, 1320, 1100, 880, 420, 460, 400, 420, 350, 270, 240, 270, 220, 240, 370, 280, 150, 160, 190, 190, 210,
        230, 250, 280, 290, 290, 340, 260, 210, 190, 210, 170, 190, 220, 150,
    ];
    let check = |cents: i64, rates: Vec<i32>, expected: i64| {
        let end = rates.iter().fold(Exact::default().plus(cents), |balance, rate| balance.grow(*rate));
        assert_eq!(end.cents(), expected, "{cents} en {} meses", rates.len());
    };
    check(123456789, vec![200; 360], 154019890913);
    check(-999999, vec![235; 240], -263683434);
    check(75000000, published.to_vec(), 275343049);
    check(33, published.repeat(4), 5995);
    check(100000000000000, vec![300; 36], 289827832800267);
    // Lo absurdo se frena en el tope, sin desbordar.
    assert!((0..5_000).fold(Exact::default().plus(money::MAX), |balance, _| balance.grow(99_999)).cents() > 0);
}

#[test]
fn validates_dates() {
    assert_eq!(Month::new(2024, 2).unwrap().days(), 29);
    assert_eq!(Month::new(2100, 2).unwrap().days(), 28);
    for text in ["2026-02-29", "2026-13-01", "2026-00-10", "2026-01-00", "2026-01", "2026-01-01-01", "hoy"] {
        assert!(text.parse::<Date>().is_err(), "{text}");
    }
    assert_eq!(date("2026-12-31").month().next().first_day(), date("2027-01-01"));
}

#[test]
fn inflation_compounds_on_the_closing_balance() {
    let mut app = app();
    add(&mut app, "2026-03-31", "loan", "1000");
    add(&mut app, "2026-04-01", "loan", "500"); // El día 1 no recibe el índice de marzo.
    let out = view(&mut app, 1);
    let ars = &out["detail"]["ars"];
    // 1000 → +3,4 % = 1034; +500 = 1534; +2,6 % = 1573,884; +2,1 % = 1606,9356
    assert_eq!(ars["balance"], 160_694);
    assert_eq!(ars["inflation"], 10_694);
    let types: Vec<_> = ars["lines"].as_array().unwrap().iter().map(|l| l["type"].as_str().unwrap()).collect();
    assert_eq!(types, ["move", "inflation", "move", "inflation", "inflation"]);
    assert_eq!(ars["lines"][1]["date"], "2026-04-01");
    assert_eq!(ars["history"].as_array().unwrap().len(), 4);
}

#[test]
fn unknown_months_are_pending_and_do_not_stop_the_rest() {
    let mut app = app();
    add(&mut app, "2025-12-10", "loan", "1000");
    let ars = view(&mut app, 1)["detail"]["ars"].clone();
    assert_eq!(ars["pending"], json!(["2025-12"]));
    assert_eq!(ars["lines"].as_array().unwrap().len(), 6);
}

#[test]
fn only_pesos_lent_are_adjusted() {
    // Los archivos viejos podían tener el ajuste apagado: ya no se puede.
    let account = |id: u32, kind: &str, currency: &str| {
        json!({ "id": id, "name": id.to_string(), "kind": kind, "indexed": false, "moves": [
            { "id": id, "date": "2026-05-10", "currency": currency, "kind": "loan", "amount": 10_000 }] })
    };
    let text = json!({ "app": "PonteContable", "version": 1,
        "rates": { "2026-05": { "value": 210, "source": "indec" } },
        "accounts": [account(1, "loan", "ARS"), account(2, "loan", "USD"), account(3, "own", "ARS")] });
    let mut app = App::default();
    ok(&mut app, json!({ "op": "load", "text": text.to_string() }));
    let totals = view(&mut app, 1)["totals"].clone();
    assert_eq!(
        (&totals["owed_ars"], &totals["owed_usd"], &totals["own_ars"]),
        (&json!(10_210), &json!(10_000), &json!(10_000))
    );
}

#[test]
fn negative_balances_count_as_what_i_owe() {
    let mut app = app();
    add(&mut app, "2026-06-01", "repayment", "100");
    let out = view(&mut app, 1);
    assert_eq!((&out["totals"]["owed_ars"], &out["totals"]["owe_ars"]), (&json!(0), &json!(10_000)));
}

#[test]
fn own_accounts_stay_out_of_what_i_am_owed() {
    let mut app = app();
    add(&mut app, "2026-06-01", "loan", "100");
    edit(&mut app, json!({ "do": "update_account", "id": 1, "input": { "name": "Ana", "kind": "own" } }));
    let out = view(&mut app, 1);
    assert_eq!((&out["totals"]["owed_ars"], &out["totals"]["own_ars"]), (&json!(0), &json!(10_000)));
}

#[test]
fn settled_accounts_are_archived_until_they_move_again() {
    let mut app = app();
    let archived = |app: &mut App| view(app, 1)["accounts"][0]["archived"].clone();
    assert_eq!(archived(&mut app), false, "una cuenta nueva no está saldada");
    add(&mut app, "2026-06-01", "loan", "100");
    assert_eq!(archived(&mut app), false);
    add(&mut app, "2026-06-02", "repayment", "100");
    assert_eq!(archived(&mut app), true);
    add(&mut app, "2026-06-03", "loan", "50");
    assert_eq!(archived(&mut app), false);
}

#[test]
fn opens_files_from_before_the_rename() {
    let mut app = app();
    add(&mut app, "2026-06-01", "loan", "100");
    let text = app.respond(&json!({ "op": "file" }).to_string())["text"].as_str().unwrap().to_string();
    let old = text.replace("PonteContable", "ContablePon");
    assert_ne!(old, text);
    assert_eq!(app.respond(&json!({ "op": "load", "text": old }).to_string()), json!({}));
    assert_eq!(app.respond(&json!({ "op": "file" }).to_string())["text"], text);
}

#[test]
fn an_account_is_settled_only_if_both_currencies_are() {
    let mut app = app();
    add(&mut app, "2026-06-01", "loan", "100");
    add(&mut app, "2026-06-02", "repayment", "100");
    assert_eq!(view(&mut app, 1)["accounts"][0]["archived"], true);
    let input = json!({ "date": "2026-06-01", "currency": "USD", "kind": "loan", "amount": "5" });
    edit(&mut app, json!({ "do": "add_move", "account": 1, "input": input }));
    let account = view(&mut app, 1)["accounts"][0].clone();
    assert_eq!((&account["ars"], &account["usd"], &account["archived"]), (&json!(0), &json!(500), &json!(false)));
}

#[test]
fn short_histories_go_day_by_day() {
    let mut app = app();
    add(&mut app, "2026-05-30", "loan", "100");
    add(&mut app, "2026-06-02", "repayment", "40");
    let mut history = |today: &str| {
        let out = app.respond(&json!({ "op": "view", "today": today, "account": 1 }).to_string());
        let points = out["detail"]["ars"]["history"].as_array().unwrap().clone();
        points
            .iter()
            .map(|p| (p["at"].as_str().unwrap().to_string(), p["balance"].as_i64().unwrap()))
            .collect::<Vec<_>>()
    };
    let days = history("2026-06-03");
    // El 1 de junio suma la inflación de mayo, 2,1 %.
    let expected = [("05-30", 10_000), ("05-31", 10_000), ("06-01", 10_210), ("06-02", 6_210), ("06-03", 6_210)];
    assert_eq!(days, expected.map(|(day, balance)| (format!("2026-{day}"), balance)));
    assert_eq!(
        history("2026-07-01").iter().map(|p| p.0.as_str()).collect::<Vec<_>>(),
        ["2026-05", "2026-06", "2026-07"]
    );
}

#[test]
fn rejects_bad_input_and_says_where() {
    let mut app = app();
    for (day, kind, amount, field) in [
        ("2026-06-16", "loan", "1", "date"),
        ("", "loan", "1", "date"),
        ("2026-06-01", "loan", "x", "amount"),
        ("2026-06-01", "loan", "0", "amount"),
        ("2026-06-01", "repayment", "-5", "amount"),
    ] {
        assert_eq!(add(&mut app, day, kind, amount)["field"], field);
    }
    assert_eq!(edit(&mut app, json!({ "do": "add_account", "input": { "name": " ANA " } }))["field"], "name");
    assert_eq!(edit(&mut app, json!({ "do": "set_rate", "month": "2026-06", "value": "2" }))["field"], "month");
    assert_eq!(edit(&mut app, json!({ "do": "set_rate", "month": "2026-05", "value": "dos" }))["field"], "value");
    assert_eq!(edit(&mut app, json!({ "do": "set_rate", "month": "2026-05", "value": "2,217" }))["field"], "value");
    assert!(edit(&mut app, json!({ "do": "delete_move", "id": 99 }))["error"].is_string());
    assert!(app.respond("{").get("error").is_some());
}

#[test]
fn edits_moves_between_dates_and_accounts() {
    let mut app = app();
    edit(&mut app, json!({ "do": "add_account", "input": { "name": "Beto" } }));
    let first = add(&mut app, "2026-06-01", "loan", "10")["id"].clone();
    add(&mut app, "2026-06-01", "loan", "20");
    let amounts = |app: &mut App, id| -> Vec<i64> {
        let out = view(app, id);
        out["detail"]["ars"]["lines"].as_array().unwrap().iter().map(|l| l["amount"].as_i64().unwrap()).collect()
    };
    edit(
        &mut app,
        json!({ "do": "update_move", "id": first, "account": 1, "input": input("2026-06-01", "adjust", "-15") }),
    );
    assert_eq!(amounts(&mut app, 1), [-1_500, 2_000]);
    edit(
        &mut app,
        json!({ "do": "update_move", "id": first, "account": 1, "input": input("2026-06-02", "loan", "15") }),
    );
    assert_eq!(amounts(&mut app, 1), [2_000, 1_500]);
    edit(
        &mut app,
        json!({ "do": "update_move", "id": first, "account": 2, "input": input("2026-06-02", "loan", "15") }),
    );
    assert_eq!((amounts(&mut app, 1), amounts(&mut app, 2)), (vec![2_000], vec![1_500]));
}

#[test]
fn undo_keeps_downloaded_rates() {
    let mut app = app();
    add(&mut app, "2026-06-01", "loan", "10");
    ok(&mut app, json!({ "op": "rates", "official": [["2025-12", 2.8]], "backup": [] }));
    edit(&mut app, json!({ "do": "undo" }));
    let out = view(&mut app, 1);
    assert_eq!((&out["accounts"][0]["moves"], &out["rates"]["2025-12"]["value"]), (&json!(0), &json!(280)));
    edit(&mut app, json!({ "do": "redo" }));
    assert_eq!(view(&mut app, 1)["accounts"][0]["moves"], 1);
    assert_eq!(view(&mut app, 1)["canRedo"], false);
}

#[test]
fn official_beats_backup_and_manual_beats_both() {
    let mut app = App::default();
    let rate = |app: &mut App| ok(app, json!({ "op": "view", "today": TODAY }))["rates"]["2026-05"].clone();
    let fetch = |app: &mut App, official: Value, backup: Value| {
        ok(app, json!({ "op": "rates", "official": official, "backup": backup }))["changed"].clone()
    };
    fetch(&mut app, json!([]), json!([["2026-05", 2.0]]));
    assert_eq!(rate(&mut app), json!({ "value": 200, "source": "backup" }));
    assert_eq!(fetch(&mut app, json!([["2026-05", 2.149]]), json!([["2026-05", 2.0]])), 1);
    assert_eq!(rate(&mut app), json!({ "value": 210, "source": "indec" }));
    assert_eq!(fetch(&mut app, json!([]), json!([["2026-05", 2.0]])), 0);
    edit(&mut app, json!({ "do": "set_rate", "month": "2026-05", "value": "3,25%" }));
    fetch(&mut app, json!([["2026-05", 2.1]]), json!([]));
    assert_eq!(rate(&mut app), json!({ "value": 325, "source": "manual" }));
    edit(&mut app, json!({ "do": "set_rate", "month": "2026-05", "value": "" }));
    assert!(rate(&mut app).is_null());
    assert_eq!(fetch(&mut app, json!([["2026-05", 2.1]]), json!([])), 1);
    edit(&mut app, json!({ "do": "set_rate", "month": "2026-05", "value": "" }));
    assert_eq!(rate(&mut app)["source"], "indec", "vaciar un índice publicado no lo borra");
}

#[test]
fn file_round_trips_and_rejects_foreign_ones() {
    let mut app = app();
    add(&mut app, "2026-06-01", "loan", "10,55");
    let text = ok(&mut app, json!({ "op": "file" }))["text"].as_str().unwrap().to_string();
    let book = Book::from_json(&text).unwrap();
    assert_eq!(book.to_json(), text);

    for (from, to) in [
        ("\"version\": 1", "\"version\": 2"),
        ("PonteContable", "Otra"),
        ("2026-06-01", "2026-06-31"),
        ("1055", "999999999999999999"),
        ("\"moves\"", "\"moves\": 3, \"x\""),
    ] {
        assert!(Book::from_json(&text.replacen(from, to, 1)).is_err(), "{from}");
    }
    assert!(Book::from_json("").is_err());
    let before = view(&mut app, 1);
    assert!(app.respond(&json!({ "op": "load", "text": "{}" }).to_string())["error"].is_string());
    assert_eq!(view(&mut app, 1), before, "un archivo malo no pisa lo abierto");
}

#[test]
fn renames_categories() {
    let mut app = app();
    let mut item = input("2026-06-01", "loan", "10");
    item["category"] = json!("Comida");
    edit(&mut app, json!({ "do": "add_move", "account": 1, "input": item }));
    edit(&mut app, json!({ "do": "rename_category", "from": "Comida", "to": "Alimentos" }));
    assert_eq!(view(&mut app, 1)["categories"], json!([["Alimentos", 1]]));
}

#[test]
fn exports_csv_and_summary() {
    let mut app = app();
    let mut item = input("2026-05-20", "loan", "1.000");
    item["note"] = json!("=SUMA(1;2) \"x\"");
    edit(&mut app, json!({ "do": "add_move", "account": 1, "input": item }));
    let csv = ok(&mut app, json!({ "op": "csv", "today": TODAY }))["text"].as_str().unwrap().to_string();
    assert!(csv.contains("Ana;20/05/2026;;ARS;Préstamo;1.000,00;1.000,00;;;\"'=SUMA(1;2) \"\"x\"\"\"\r\n"), "{csv}");
    assert!(csv.contains("Ana;01/06/2026;;ARS;Inflación;21,00;1.021,00;;;mayo 2026: 2,10 %"), "{csv}");
    let text =
        ok(&mut app, json!({ "op": "share", "today": TODAY, "account": 1 }))["text"].as_str().unwrap().to_string();
    assert!(text.contains("Saldo: $ 1.021,00") && !text.contains("Dólares"), "{text}");
}

#[test]
fn future_moves_do_not_get_future_inflation() {
    let text = json!({ "app": "PonteContable", "version": 1,
        "rates": { "2026-06": { "value": 200, "source": "manual" } },
        "accounts": [{ "id": 1, "name": "Ana", "moves": [
            { "id": 1, "date": "2026-06-10", "currency": "ARS", "kind": "loan", "amount": 100 },
            { "id": 2, "date": "2026-08-10", "currency": "ARS", "kind": "loan", "amount": 100 }] }] });
    let book = Book::from_json(&text.to_string()).unwrap();
    let view: Ledger = ledger(&book.accounts[0], Currency::Ars, &book.rates, date(TODAY));
    assert_eq!(view.balance, 200);
    assert!(view.lines.iter().all(|line| matches!(line, Line::Move { .. })));
    assert!(view.pending.is_empty());
}
