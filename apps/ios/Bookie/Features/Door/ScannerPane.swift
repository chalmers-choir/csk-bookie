import BookieDoor
import SwiftUI

#if os(iOS)
    import AVFoundation
    import VisionKit
#endif

/// The live QR scanner, or the reason it isn't available.
struct ScannerPane: View {
    let store: DoorStore
    /// False while another door screen covers the scanner, so it stops reading codes.
    let isActive: Bool
    let camera: CameraAccess
    let onUnavailable: () -> Void

    var body: some View {
        Group {
            switch camera {
            case .checking:
                ProgressView("Starting the camera…")
            case .ready:
                #if os(iOS)
                    QRScanner(
                        isActive: isActive,
                        onCode: { code in Task { await store.codeInView(code) } },
                        onCodeLeft: { store.codeLeftView($0) },
                        onUnavailable: onUnavailable
                    )
                    .overlay {
                        if !store.acceptsScans {
                            Color.black.opacity(0.45)
                                .overlay {
                                    if store.isWorking { ProgressView().tint(.white) }
                                }
                                .accessibilityHidden(true)
                        }
                    }
                    .ignoresSafeArea()
                    .accessibilityLabel("QR scanner")
                    .accessibilityValue(store.acceptsScans ? "Ready to scan" : "Paused")
                #endif
            case .denied:
                unavailable(
                    "Camera access is off",
                    detail:
                        "Turn on camera access for CSK Bookie in Settings, or use Search to admit guests.",
                    showsSettings: true
                )
            case .unavailable:
                unavailable(
                    "Camera scanning isn't available",
                    detail: "Use Search to look up guests and check in their Tickets.",
                    showsSettings: false
                )
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func unavailable(_ title: String, detail: String, showsSettings: Bool) -> some View {
        ContentUnavailableView {
            Label(title, systemImage: "camera.badge.ellipsis")
        } description: {
            Text(detail)
        } actions: {
            #if os(iOS)
                if showsSettings, let settings = URL(string: UIApplication.openSettingsURLString) {
                    Link("Open Settings", destination: settings)
                }
            #endif
        }
    }
}

enum CameraAccess {
    case checking
    case ready
    case denied
    case unavailable

    /// Asks for camera access when needed and reports whether the QR scanner can run.
    @MainActor
    static func request() async -> CameraAccess {
        #if os(iOS)
            guard DataScannerViewController.isSupported else { return .unavailable }
            switch AVCaptureDevice.authorizationStatus(for: .video) {
            case .authorized:
                break
            case .notDetermined:
                guard await AVCaptureDevice.requestAccess(for: .video) else { return .denied }
            default:
                return .denied
            }
            return DataScannerViewController.isAvailable ? .ready : .unavailable
        #else
            return .unavailable
        #endif
    }
}

#if os(iOS)
    /// VisionKit's live scanner, limited to QR codes.
    ///
    /// It reports a code on every frame it is seen and once more when it leaves view.
    /// `DoorStore` decides which frames become scans.
    private struct QRScanner: UIViewControllerRepresentable {
        let isActive: Bool
        let onCode: (String) -> Void
        let onCodeLeft: (String) -> Void
        let onUnavailable: () -> Void

        func makeUIViewController(context: Context) -> DataScannerViewController {
            let scanner = DataScannerViewController(
                recognizedDataTypes: [.barcode(symbologies: [.qr])],
                qualityLevel: .balanced,
                recognizesMultipleItems: false,
                isHighFrameRateTrackingEnabled: false,
                isPinchToZoomEnabled: true,
                isGuidanceEnabled: true,
                isHighlightingEnabled: true
            )
            scanner.delegate = context.coordinator
            return scanner
        }

        func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {
            context.coordinator.parent = self
            if isActive, !scanner.isScanning {
                do {
                    try scanner.startScanning()
                } catch {
                    let coordinator = context.coordinator
                    Task { coordinator.reportUnavailable() }
                }
            } else if !isActive, scanner.isScanning {
                scanner.stopScanning()
            }
        }

        static func dismantleUIViewController(
            _ scanner: DataScannerViewController, coordinator: Coordinator
        ) {
            scanner.stopScanning()
        }

        func makeCoordinator() -> Coordinator { Coordinator(parent: self) }

        @MainActor
        final class Coordinator: NSObject, DataScannerViewControllerDelegate {
            var parent: QRScanner

            init(parent: QRScanner) {
                self.parent = parent
            }

            func dataScanner(
                _ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem],
                allItems: [RecognizedItem]
            ) {
                guard parent.isActive else { return }
                codes(in: addedItems).forEach(parent.onCode)
            }

            func dataScanner(
                _ dataScanner: DataScannerViewController, didUpdate updatedItems: [RecognizedItem],
                allItems: [RecognizedItem]
            ) {
                guard parent.isActive else { return }
                codes(in: updatedItems).forEach(parent.onCode)
            }

            func dataScanner(
                _ dataScanner: DataScannerViewController, didRemove removedItems: [RecognizedItem],
                allItems: [RecognizedItem]
            ) {
                codes(in: removedItems).forEach(parent.onCodeLeft)
            }

            func dataScanner(
                _ dataScanner: DataScannerViewController,
                becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable
            ) {
                reportUnavailable()
            }

            func reportUnavailable() {
                if parent.isActive { parent.onUnavailable() }
            }

            private func codes(in items: [RecognizedItem]) -> [String] {
                items.compactMap {
                    if case .barcode(let barcode) = $0 { barcode.payloadStringValue } else { nil }
                }
            }
        }
    }
#endif
