//! Índices mensuales: de dónde salen y cuál gana.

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

/// Incorpora lo descargado. Devuelve cuántos meses cambiaron.
/// Lo manual no se pisa y el respaldo no reemplaza a lo oficial.
pub fn merge(rates: &mut Rates, official: &Published, backup: &Published) -> usize {
    let before = rates.clone();
    for (source, list) in [(Source::Backup, backup), (Source::Indec, official)] {
        for (month, percent) in list.iter().filter(|(month, _)| *month >= FIRST) {
            let Some(value) = to_rate(*percent) else { continue };
            let keep = match rates.get(month).map(|r| r.source) {
                Some(Source::Manual) => true,
                Some(Source::Indec) => source == Source::Backup,
                _ => false,
            };
            if !keep {
                rates.insert(*month, Rate { value, source });
            }
        }
    }
    rates.iter().filter(|(month, rate)| before.get(month) != Some(rate)).count()
}
