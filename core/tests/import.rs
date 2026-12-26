use contablepon_core::{import, App};
use serde_json::{json, Value};

const TODAY: &str = "2026-06-15";

fn app() -> App {
    let mut app = App::default();
    let official = json!([["2026-01", 2.88], ["2026-02", 2.9], ["2026-03", 3.4], ["2026-04", 2.6], ["2026-05", 2.1]]);
    app.respond(&json!({ "op": "rates", "official": official, "backup": [] }).to_string());
    app.set_import(import::read(include_bytes!("fixtures/planilla.xlsx")));
    app
}

fn ask(app: &mut App, request: Value) -> Value {
    let out = app.respond(&request.to_string());
    assert!(out.get("error").is_none(), "{out}");
    out
}

fn import_all(app: &mut App) {
    let preview = ask(app, json!({ "op": "import_preview", "today": TODAY }));
    let choices: Vec<Value> = preview["sheets"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| json!({ "title": s["title"], "name": s["name"] }))
        .collect();
    ask(app, json!({ "op": "import_apply", "choices": choices }));
}

#[test]
fn reads_sheets_and_finds_mistakes() {
    let mut app = app();
    let out = ask(&mut app, json!({ "op": "import_preview", "today": TODAY }));
    let names: Vec<_> = out["sheets"].as_array().unwrap().iter().map(|s| s["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["Ana B.", "Ana B.", "Obra", "Carlos D.", "Registro interno", "Sin fechas"]);

    let issues: Vec<String> = out["issues"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| {
            format!(
                "{} {} {}",
                i["sheet"].as_str().unwrap(),
                i["cell"].as_str().unwrap(),
                i["message"].as_str().unwrap()
            )
        })
        .collect();
    let expected = [
        "Inflación B6 El índice de abril de 2026",
        "Ana B. C6 La inflación se calcula sobre B4 en vez de B6",
        "Ana B. A9 La fecha 20/03/2026 está cargada después",
        "Ana B. A2 La fila 2 no tiene fecha",
        "Ana B. (dolares) A3 La fila 3 no tiene fecha",
        "Obra B4 El saldo se calcula desde B2",
        "Sin fechas (dolares) A2 Ninguna fila",
        "Ana B.  Falta aplicar la inflación de mayo 2026",
        "Obra  Falta aplicar la inflación de mayo 2026",
    ];
    assert_eq!(issues.len(), expected.len(), "{issues:#?}");
    for text in expected {
        assert!(issues.iter().any(|i| i.starts_with(text)), "falta «{text}» en {issues:#?}");
    }
}

#[test]
fn creates_accounts_joining_currencies() {
    let mut app = app();
    import_all(&mut app);
    let out = ask(&mut app, json!({ "op": "view", "today": TODAY, "account": 1 }));
    let accounts = out["accounts"].as_array().unwrap();
    assert_eq!(accounts.len(), 5);
    assert_eq!((&accounts[0]["usd"], &accounts[0]["moves"]), (&json!(20_000), &json!(7)));
    assert_eq!((&accounts[2]["archived"], &accounts[3]["kind"]), (&json!(true), &json!("own")));

    // (1500) ·1,029 = 1543,50; (−200) ·1,029 = 1382,46; (+150) ·1,034 = 1584,56; ·1,026 = 1625,76; ·1,021 = 1659,90
    assert_eq!(accounts[0]["ars"], 165_990);
    let lines = out["detail"]["ars"]["lines"].as_array().unwrap();
    let first = &lines[0];
    assert_eq!(
        (&first["kind"], &first["date"], &first["approx"]),
        (&json!("opening"), &json!("2026-01-10"), &json!(true))
    );
    let moves: Vec<_> = lines.iter().filter(|l| l["type"] == "move").collect();
    assert_eq!((&moves[1]["category"], &moves[1]["kind"]), (&json!("Alimentos"), &json!("loan")));
    assert_eq!((&moves[2]["kind"], &moves[2]["amount"]), (&json!("repayment"), &json!(-20_000)));
    assert_eq!(moves[3]["method"], "transfer");
}

#[test]
fn importing_twice_replaces_instead_of_duplicating() {
    let mut app = app();
    import_all(&mut app);
    let before = ask(&mut app, json!({ "op": "view", "today": TODAY }))["accounts"].clone();
    app.set_import(import::read(include_bytes!("fixtures/planilla.xlsx")));
    import_all(&mut app);
    assert_eq!(ask(&mut app, json!({ "op": "view", "today": TODAY }))["accounts"], before);
}

#[test]
fn rejects_what_is_not_a_spreadsheet() {
    assert!(import::read(b"").is_err());
    assert!(import::read(b"PK\x03\x04 roto").is_err());
    let whole = include_bytes!("fixtures/planilla.xlsx");
    assert!(import::read(&whole[..whole.len() / 2]).is_err());
}
