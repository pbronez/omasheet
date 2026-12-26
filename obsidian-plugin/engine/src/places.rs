//! Places in a note, as the editor counts them.

use serde::Serialize;
use std::ops::Range;

/// A stretch of a note, in UTF-16 units from its start, which is how
/// JavaScript and the editor count.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Place {
    pub from: usize,
    pub to: usize,
}

/// Turns the bytes Rust counts in into places, and back.
pub struct Places {
    /// After each character that is longer in bytes than in UTF-16 units: the
    /// byte, and the unit it is.
    steps: Vec<(usize, usize)>,
    bytes: usize,
    units: usize,
}

impl Places {
    pub fn of(text: &str) -> Places {
        let mut steps = Vec::new();
        let (mut bytes, mut units) = (0, 0);
        for c in text.chars() {
            bytes += c.len_utf8();
            units += c.len_utf16();
            if c.len_utf8() != c.len_utf16() {
                steps.push((bytes, units));
            }
        }
        Places {
            steps,
            bytes,
            units,
        }
    }

    fn unit(&self, byte: usize) -> usize {
        let after = self.steps.partition_point(|s| s.0 <= byte);
        let (b, u) = after.checked_sub(1).map_or((0, 0), |i| self.steps[i]);
        u + byte.min(self.bytes) - b.min(byte)
    }

    /// The byte that UTF-16 unit `unit` starts at.
    pub fn byte(&self, unit: usize) -> usize {
        let after = self.steps.partition_point(|s| s.1 <= unit);
        let (b, u) = after.checked_sub(1).map_or((0, 0), |i| self.steps[i]);
        b + unit.min(self.units) - u.min(unit)
    }

    pub fn place(&self, bytes: &Range<usize>) -> Place {
        Place {
            from: self.unit(bytes.start),
            to: self.unit(bytes.end),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn places_count_as_the_editor_does() {
        let text = "é 😀 x€y";
        let places = Places::of(text);
        for (byte, c) in text.char_indices() {
            let unit = text[..byte].encode_utf16().count();
            let place = places.place(&(byte..byte + c.len_utf8()));
            assert_eq!((place.from, place.to), (unit, unit + c.len_utf16()), "{c}");
            assert_eq!(places.byte(unit), byte, "{c}");
        }
    }
}
