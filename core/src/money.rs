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

/// Saldo con doce decimales de peso. La inflación compuesta genera fracciones de centavo:
/// si se redondearan cada mes, el error se acumularía. Se redondea solo al mostrar.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Exact(i128);

impl Exact {
    /// Unidades por centavo.
    const SCALE: i128 = 10_000_000_000;
    /// Tope que deja lugar para multiplicar por cualquier índice sin desbordar.
    const LIMIT: i128 = (i64::MAX / 4) as i128 * Self::SCALE;

    pub fn plus(self, cents: i64) -> Self {
        Self((self.0 + i128::from(cents) * Self::SCALE).clamp(-Self::LIMIT, Self::LIMIT))
    }

    /// Suma una tasa en centésimos de punto (`220` = 2,2 %).
    pub fn grow(self, rate: i32) -> Self {
        Self((self.0 + divide(self.0 * i128::from(rate), 10_000)).clamp(-Self::LIMIT, Self::LIMIT))
    }

    pub fn cents(self) -> i64 {
        divide(self.0, Self::SCALE) as i64
    }

    pub fn is_zero(self) -> bool {
        self.0 == 0
    }
}

/// Redondea al más cercano; la mitad se aleja del cero.
fn divide(value: i128, by: i128) -> i128 {
    (value + value.signum() * by / 2) / by
}
