//! A tiny seeded random number generator (SplitMix64).
//!
//! Why our own? Two runs with the same seed must give exactly the same
//! numbers on every machine, including inside the browser (WebAssembly).
//! Writing ~10 lines here avoids any dependency that could change behaviour
//! between versions.

/// Random number generator. Give it a seed; it always produces the same
/// sequence of numbers for that seed.
#[derive(Debug, Clone)]
pub struct Rng {
    state: u64,
}

impl Rng {
    /// Create a generator from a seed (any u64 value).
    pub fn new(seed: u64) -> Self {
        Rng { state: seed }
    }

    /// Next random 64-bit integer.
    pub fn next_u64(&mut self) -> u64 {
        // "Golden ratio" increment, then scramble the bits.
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// Pick an index at random, where index `i` is chosen with probability
    /// `weights[i] / sum(weights)`. Used for vehicle types and turns.
    pub fn weighted_index(&mut self, weights: &[f64]) -> usize {
        let total: f64 = weights.iter().sum();
        let mut roll = self.next_f64() * total;
        for (i, weight) in weights.iter().enumerate() {
            if roll < *weight {
                return i;
            }
            roll -= weight;
        }
        // Only reached through rounding error: fall back to the last index.
        weights.len() - 1
    }

    /// Random number in the half-open range [0, 1).
    pub fn next_f64(&mut self) -> f64 {
        // Keep the top 53 bits: exactly the precision of an f64 mantissa.
        (self.next_u64() >> 11) as f64 * (1.0 / (1u64 << 53) as f64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_seed_gives_same_sequence() {
        let mut a = Rng::new(42);
        let mut b = Rng::new(42);
        for _ in 0..1000 {
            assert_eq!(a.next_u64(), b.next_u64());
        }
    }

    #[test]
    fn different_seeds_give_different_sequences() {
        let mut a = Rng::new(1);
        let mut b = Rng::new(2);
        assert_ne!(a.next_u64(), b.next_u64());
    }

    #[test]
    fn weighted_index_never_picks_zero_weight_and_follows_weights() {
        let mut rng = Rng::new(3);
        let mut counts = [0u32; 3];
        for _ in 0..30_000 {
            counts[rng.weighted_index(&[1.0, 0.0, 3.0])] += 1;
        }
        assert_eq!(counts[1], 0, "zero weight must never be chosen");
        let share_first = counts[0] as f64 / 30_000.0;
        assert!((share_first - 0.25).abs() < 0.01, "share {share_first}");
    }

    #[test]
    fn floats_are_in_zero_to_one() {
        let mut rng = Rng::new(7);
        for _ in 0..10_000 {
            let x = rng.next_f64();
            assert!((0.0..1.0).contains(&x), "value out of range: {x}");
        }
    }
}
