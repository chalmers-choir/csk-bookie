#if os(iOS)
    import BookieDoor
    import CoreHaptics
    import UIKit

    @MainActor
    final class ScanHaptics {
        private var engine: CHHapticEngine?
        private var nextFeedbackTime: TimeInterval = 0

        func play(_ feedback: ScanFeedback) {
            guard CHHapticEngine.capabilitiesForHardware().supportsHaptics else {
                playSystemFeedback(feedback)
                return
            }

            do {
                let engine = try engine ?? CHHapticEngine()
                if self.engine == nil {
                    engine.playsHapticsOnly = true
                    engine.isAutoShutdownEnabled = true
                    self.engine = engine
                }

                // Start again after an interruption and create a fresh player in case the server reset.
                try engine.start()
                let pattern = try CHHapticPattern(events: events(for: feedback), parameters: [])
                let player = try engine.makePlayer(with: pattern)
                let now = ProcessInfo.processInfo.systemUptime
                let delay = max(0, nextFeedbackTime - now)
                try player.start(
                    atTime: delay == 0 ? CHHapticTimeImmediate : engine.currentTime + delay)
                nextFeedbackTime = now + delay + pattern.duration + 0.08
            } catch {
                engine = nil
                nextFeedbackTime = 0
                playSystemFeedback(feedback)
            }
        }

        private func events(for feedback: ScanFeedback) -> [CHHapticEvent] {
            switch feedback {
            case .checkedIn:
                [tap()]
            case .alreadyCheckedIn:
                [tap(), tap(at: 0.10)]
            case .paymentRequired:
                [pulse(intensity: 0.45, duration: 0.10), tap(at: 0.15)]
            case .failed:
                [pulse(intensity: 0.8, duration: 0.32)]
            }
        }

        private func tap(at time: TimeInterval = 0) -> CHHapticEvent {
            CHHapticEvent(
                eventType: .hapticTransient,
                parameters: [
                    CHHapticEventParameter(parameterID: .hapticIntensity, value: 0.9),
                    CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.9),
                ],
                relativeTime: time)
        }

        private func pulse(intensity: Float, duration: TimeInterval) -> CHHapticEvent {
            CHHapticEvent(
                eventType: .hapticContinuous,
                parameters: [
                    CHHapticEventParameter(parameterID: .hapticIntensity, value: intensity),
                    CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.25),
                ],
                relativeTime: 0,
                duration: duration)
        }

        private func playSystemFeedback(_ feedback: ScanFeedback) {
            switch feedback {
            case .alreadyCheckedIn:
                UINotificationFeedbackGenerator().notificationOccurred(.error)
            case .paymentRequired:
                UINotificationFeedbackGenerator().notificationOccurred(.warning)
            case .checkedIn:
                UIImpactFeedbackGenerator(style: .rigid).impactOccurred()
            case .failed:
                UINotificationFeedbackGenerator().notificationOccurred(.error)
            }
        }
    }
#endif
