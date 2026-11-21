#if os(iOS)
    import AppIntents
    import Foundation
    import Observation

    @MainActor
    @Observable
    final class ScannerLaunch {
        static let shared = ScannerLaunch()
        var request: UUID?

        private init() {}
    }

    @available(iOS 18.0, *)
    struct OpenScannerIntent: OpenIntent {
        static let title: LocalizedStringResource = "Open Bookie Scanner"
        static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

        @available(iOS 26.0, *)
        static let supportedModes: IntentModes = .foreground

        @Parameter(title: "Target", default: .scanner)
        var target: Target

        @MainActor
        func perform() async throws -> some IntentResult {
            ScannerLaunch.shared.request = UUID()
            return .result()
        }

        enum Target: String, AppEnum {
            case scanner

            static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Bookie screen")
            static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
                .scanner: "Ticket scanner"
            ]
        }
    }
#endif
