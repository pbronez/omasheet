//! The exchange rates in use, and which results depend on them.

use siquant::Registry;
use std::sync::{Mutex, MutexGuard};

/// The rates in use and their date, by currency in lower case.
struct Rates {
    date: String,
    of: Vec<(String, f64)>,
}

static RATES: Mutex<Option<Rates>> = Mutex::new(None);

/// Holds the rates still while a note is calculated.
pub struct Held(MutexGuard<'static, Option<Rates>>);

pub fn hold() -> Held {
    Held(RATES.lock().unwrap_or_else(|e| e.into_inner()))
}

impl Held {
    fn known(&mut self) -> &Rates {
        self.0.get_or_insert_with(|| {
            let reg = Registry::builtin();
            let codes = reg.units().filter(|u| u.currency && u.symbol != "USD");
            let of = codes.filter_map(|u| Some((u.symbol.to_lowercase(), reg.rate(u.symbol)?)));
            Rates {
                date: reg.rates_as_of(),
                of: of.collect(),
            }
        })
    }

    pub fn date(&mut self) -> String {
        self.known().date.clone()
    }

    /// Calls `calculate` with rates moved from the ones in use, each currency
    /// by another amount. What it gives differs from what it gives without
    /// only where it depends on a rate.
    pub fn moved<T>(&mut self, calculate: impl FnOnce() -> T) -> T {
        self.set(1.0);
        let got = calculate();
        self.set(0.0);
        got
    }

    /// Puts the rates in use in the registry, moved by `shift`.
    pub fn set(&mut self, shift: f64) {
        let rates = self.known();
        let moved = rates.of.iter().enumerate();
        let moved = moved.map(|(n, (code, r))| (code.as_str(), r * (1.0 + shift * (n + 1) as f64)));
        Registry::builtin().set_rates(&rates.date, moved);
    }

    /// Takes the rates in `json` into use, in the form currency-api serves
    /// them, and says how many. Where it can't read them the ones before stay
    /// and it is 0.
    pub fn take(&mut self, json: &str) -> usize {
        let Ok((date, rates, _)) = omasheet_engine::rates::parse(json) else {
            return 0;
        };
        *self.0 = None;
        let rates = rates.iter().map(|(code, r)| (code.as_str(), *r));
        Registry::builtin().set_rates(&date, rates)
    }
}
