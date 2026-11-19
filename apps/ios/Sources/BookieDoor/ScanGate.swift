/// Turns a stream of camera frames into deliberate scans.
///
/// A code is submitted once and then ignored until it leaves view, so repeat
/// frames of a QR held in front of the camera never become a second scan.
struct ScanGate {
    private var seen: Set<String> = []

    /// Returns `true` when this code should be submitted, and remembers it.
    mutating func admit(_ code: String) -> Bool {
        seen.insert(code).inserted
    }

    mutating func codeLeftView(_ code: String) {
        seen.remove(code)
    }

    /// Lets every code in view be read again, for a deliberate fresh scan.
    mutating func reset() {
        seen.removeAll()
    }
}
