//! Índices mensuales: los de INDEC, salvo que se cargue uno a mano.

use crate::date::Month;
use crate::model::{Rate, Rates, Source};

/// Primer mes que se guarda: el inicio de la serie nacional de INDEC.
pub const FIRST: Month = Month { year: 2017, month: 1 };

/// Lo que se descarga, ya en porcentaje (`2.17` = 2,17 %).
pub type Published = Vec<(Month, f64)>;

/// INDEC publica con un decimal; la serie oficial trae la variación sin redondear.
fn to_rate(percent: f64) -> Option<i32> {
    (percent.is_finite() && percent.abs() < 1_000.0).then(|| (percent * 10.0).round() as i32 * 10)
}

/// Incorpora lo descargado sin pisar lo manual. Devuelve cuántos meses cambiaron.
pub fn merge(rates: &mut Rates, official: &Published) -> usize {
    let mut changed = 0;
    for (month, percent) in official.iter().filter(|(month, _)| *month >= FIRST) {
        let Some(value) = to_rate(*percent) else { continue };
        let rate = Rate { value, source: Source::Indec };
        if rates.get(month).is_some_and(|old| old.source == Source::Manual || *old == rate) {
            continue;
        }
        rates.insert(*month, rate);
        changed += 1;
    }
    changed
}
