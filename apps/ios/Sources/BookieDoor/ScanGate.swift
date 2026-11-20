/// Turns a stream of camera frames into deliberate scans.
///
/// A code must leave view and wait out its cooldown before it can be scanned again.
struct ScanGate {
    private var seen: Set<String> = []
    private var cooldowns: [String: ContinuousClock.Instant] = [:]

    /// Returns `true` when this code should be submitted, and remembers it.
    mutating func admit(_ code: String, now: ContinuousClock.Instant = .now) -> Bool {
        cooldowns = cooldowns.filter { $0.value > now }
        guard cooldowns[code] == nil else { return false }
        return seen.insert(code).inserted
    }

    mutating func scanCompleted(_ code: String, now: ContinuousClock.Instant = .now) {
        cooldowns[code] = now.advanced(by: .seconds(1))
    }

    mutating func codeLeftView(_ code: String) {
        seen.remove(code)
    }

    mutating func reset() {
        seen.removeAll()
        cooldowns.removeAll()
    }
}
