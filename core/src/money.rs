//! Importes en centavos enteros y su escritura argentina (`1.234,56`).

use crate::model::Currency;

/// Tope de un importe cargado a mano: un billón. Deja margen de sobra para componer inflación.
pub const MAX: i64 = 100_000_000_000_000;

/// Lee un importe escrito a mano. La coma es decimal y el punto separa miles,
/// salvo un único punto seguido de uno o dos dígitos (`1500.50`).
pub fn parse(text: &str) -> Result<i64, String> {
    let bad = || format!("No entiendo «{}» como importe. Probá con 1.500 o 1.500,50.", text.trim());
    let clean: String = text.chars().filter(|c| !c.is_whitespace() && *c != '$').collect::<String>().replace('−', "-");
    let clean = clean.to_uppercase().replacen("US", "", 1);
    let (negative, digits) = match clean.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, clean.strip_prefix('+').unwrap_or(&clean)),
    };
    if digits.is_empty() {
        return Err("Falta el importe.".into());
    }
    if !digits.chars().all(|c| c.is_ascii_digit() || c == '.' || c == ',') {
        return Err(bad());
    }

    let lone_dot = !digits.contains(',')
        && digits.matches('.').count() == 1
        && digits.rsplit('.').next().is_some_and(|tail| (1..=2).contains(&tail.len()));
    let (whole, cents) = match digits.split_once(if lone_dot { '.' } else { ',' }) {
        Some((whole, cents)) => (whole, cents),
        None => (digits, ""),
    };
    if cents.len() > 2 || !cents.chars().all(|c| c.is_ascii_digit()) || (whole.is_empty() && cents.is_empty()) {
        return Err(bad());
    }
    let groups: Vec<&str> = whole.split('.').collect();
    let grouped =
        groups.len() == 1 || ((1..=3).contains(&groups[0].len()) && groups[1..].iter().all(|group| group.len() == 3));
    if !grouped {
        return Err(bad());
    }

    let whole = groups.concat();
    let too_big = || "El importe es demasiado grande.".to_string();
    let units: i64 = if whole.is_empty() { 0 } else { whole.parse().map_err(|_| too_big())? };
    let cents: i64 = format!("{cents:0<2}").parse().map_err(|_| bad())?;
    let total = units.checked_mul(100).and_then(|v| v.checked_add(cents)).filter(|v| *v <= MAX).ok_or_else(too_big)?;
    Ok(if negative { -total } else { total })
}

/// `1.234,56`, sin símbolo.
pub fn plain(cents: i64) -> String {
    let abs = cents.unsigned_abs();
    let whole = (abs / 100).to_string();
    let mut out = String::new();
    if cents < 0 {
        out.push('-');
    }
    for (i, digit) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i).is_multiple_of(3) {
            out.push('.');
        }
        out.push(digit);
    }
    format!("{out},{:02}", abs % 100)
}

pub fn format(cents: i64, currency: Currency) -> String {
    let sign = if cents < 0 { "-" } else { "" };
    let symbol = match currency {
        Currency::Ars => "$",
        Currency::Usd => "US$",
    };
    let digits = plain(cents);
    format!("{sign}{symbol} {}", digits.trim_start_matches('-'))
}

/// Aplica una tasa en centésimos de punto (`220` = 2,2 %) y redondea al centavo.
pub fn percent(cents: i64, rate: i32) -> i64 {
    let product = i128::from(cents) * i128::from(rate);
    let half = if product < 0 { -5_000 } else { 5_000 };
    let result = (product + half) / 10_000;
    result.clamp(i128::from(i64::MIN / 4), i128::from(i64::MAX / 4)) as i64
}
