//! Random damage for the tests of hostile files. Same seed, same files: a failure can be replayed.

use rand::rngs::StdRng;
use rand::{Rng, RngExt, SeedableRng};

pub fn rng() -> StdRng {
    StdRng::seed_from_u64(20_261_222)
}

/// Up to eight bytes changed, inserted or removed, or the file cut.
pub fn damaged(rng: &mut StdRng, file: &[u8], useful: &[u8]) -> Vec<u8> {
    let mut out = file.to_vec();
    for _ in 0..rng.random_range(1..=8) {
        let at = rng.random_range(0..=out.len());
        let byte = if useful.is_empty() || rng.random_range(0..2) == 0 {
            rng.next_u32() as u8
        } else {
            useful[rng.random_range(0..useful.len())]
        };
        match rng.random_range(0..12) {
            0 => out.truncate(at),
            1..=4 if at < out.len() => {
                out.remove(at);
            }
            5..=8 if at < out.len() => out[at] = byte,
            _ => out.insert(at, byte),
        }
    }
    out
}
