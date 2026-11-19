# CSK Bookie native workspace

The SwiftUI app targets iOS 17 and macOS 14. It links the local `BookieAPI` and `BookieDoor` Swift package libraries, which can also be built and tested independently. The app runs the staff door: volunteer or seeded sign-in, Event selection, QR scanning, Find Booking, Door payment and undo.

## Run the app

Use Xcode 27.2 to match [Native CI](../../.github/workflows/native.yml). Open [Bookie.xcodeproj](Bookie.xcodeproj) and run the shared **Bookie** scheme on an iPhone or iPad simulator, or select **My Mac**. Approve the Swift OpenAPI Generator plugin if Xcode prompts on the first build.

Start the local API using the [repo setup](../../README.md#run-locally), then expand **Developer tools** on the Debug sign-in screen and select **Check API connection**. The check reads the seeded `winter-concert` Event through the generated client. Debug builds embed the API origin from [Debug.xcconfig](Bookie/Debug.xcconfig), which defaults to `http://localhost:3000` for the simulator and the Mac app. Release builds have no origin yet.

## Run on a physical iPhone

The Debug build talks to the API on your Mac over the local network. Use synthetic data and local credentials only.

1. **Configure the origin for your Mac.** Copy [Local.xcconfig.example](Bookie/Local.xcconfig.example) to `Bookie/Local.xcconfig`, which Git ignores. Set `BOOKIE_API_ORIGIN` to your Mac's `.local` hostname and the API port, without a path. Find the hostname with `scutil --get LocalHostName`. Write `//` as `/$()/`, because xcconfig treats `//` as a comment, for example `http:/$()/my-mac.local:3000`. Rebuild after any change. The value is embedded in the app, so Xcode and Home Screen launches use the same origin.
2. **Expose the API to the local network.** Hono listens on Mac loopback by default. Set `API_HOST` in the root `.env` to the Mac's address on the trusted network, from `ipconfig getifaddr en0`. Also set `VITE_API_PROXY_TARGET` to `http://<that address>:3000`, so guest and staff web use the same listener. While set, the API no longer answers on loopback, so the simulator and Mac app can't reach it. PostgreSQL and Mailpit stay on loopback. Use a trusted network. Remove both settings after the rehearsal. `API_HOST=0.0.0.0` also works but listens on every interface.
3. **Sign the app.** Select the **Bookie** target, then **Signing & Capabilities**. Keep **Automatically manage signing** on and choose your development team. To keep the team out of the shared project, set `DEVELOPMENT_TEAM` in `Local.xcconfig`. Set `PRODUCT_BUNDLE_IDENTIFIER` there too if your team can't use `se.csk.bookie`. [Run on a device](https://developer.apple.com/documentation/xcode/running-your-app-on-a-device)
4. **Prepare the iPhone.** Use iOS 17 or later. Connect it to the Mac and trust the computer. Turn on **Settings → Privacy & Security → Developer Mode** and restart when prompted. [Enable Developer Mode](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device). Put the iPhone and the Mac on the same Wi-Fi network.
5. **Install and verify.** Select the iPhone as the run destination and run the **Bookie** scheme. On first launch, trust the developer profile under **Settings → General → VPN & Device Management** if asked. Expand **Developer tools**, select **Check API connection**, and allow local network access. The app should report the seeded Event's title. Stop the app in Xcode, disconnect the iPhone, relaunch from the Home Screen and check again.

Debug builds allow plain HTTP only for local network hosts through `NSAllowsLocalNetworking` in [Debug-Info.plist](Bookie/Debug-Info.plist). They also provide the local network usage description. [ATS local networking](https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity/nsallowslocalnetworking)

Record the working setup in the tracking issue, without credentials:

```text
App and API commit:  <git rev-parse --short HEAD>
Xcode version:       <xcodebuild -version>
iPhone model, iOS:   <Settings → General → About>
Debug origin:        http://<mac-hostname>.local:3000
```

### Door rehearsal

Under **Developer tools**, Debug builds offer **Sign in as seeded Door Staff** and **Sign in as seeded Organizer** when the API runs with `BOOKIE_LOCAL_STAFF_SIGN_IN=true`. Use them for local checks, and use a real Volunteer sign-in code issued from staff web for the rehearsal. The bearer session lives in the Keychain on this device only.

Scanning uses VisionKit's `DataScannerViewController`. It needs an A12 or newer iPhone. The simulator and the Mac app show Find Booking instead of a camera. On the iPhone, check each of these:

- Camera prompt on first entry, then denial (**Settings → CSK Bookie → Camera** off) falling back to Find Booking.
- Printed and on-screen QR in door lighting. A held QR checks in once. It scans again only after it leaves view.
- Confirm that the viewfinder stays in place and the green edge and check-in toast clear after three seconds. Re-scan the Ticket and verify the red edge, original check-in time in the Event’s time zone, and staff display name or ID.
- For an unpaid Booking, release the payment slider early and verify that it resets. Slide it across to record payment, then check in the selected Ticket.
- A paid or free Ticket, an unpaid party arriving separately with one payment, a repeat scan, a wrong-Event scan and an unreadable or unknown code.
- Manual admission from Find Booking and confirmed undo from a result and from Booking detail.
- Stop the API or turn on Airplane Mode during a check-in or payment. The result shows **Not confirmed** and writes pause. Restore the connection. Bookie retries the same action after an authenticated read.
- Revoke or rotate the volunteer's grant during a shift. The app hides Booking data and returns to sign-in, then restores the Event only if the new session can still access it.
- Turn on VoiceOver and confirm each result is announced.

### Recover local network access

If the check can't reach the API, it shows the URL loading error.

- **Permission denied.** Open **Settings → Privacy & Security → Local Network** and turn on **CSK Bookie**. If the app isn't listed, delete it, reinstall from Xcode and allow access when prompted. [Local network privacy](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)
- **Host not found or timeout.** Check that both devices share the Wi-Fi network. Open `http://<mac-hostname>.local:3000/api/health` in Safari on the iPhone. If it fails, check `API_HOST` and the macOS firewall.
- **"Set BOOKIE_API_ORIGIN" message.** The embedded origin is missing or malformed, or it contains a path. Usually the `//` escape is missing. Fix `Local.xcconfig` and rebuild.

## Swift package and OpenAPI

[Package.swift](Package.swift) defines the `BookieAPI` and `BookieDoor` libraries and their `BookieAPITests` and `BookieDoorTests` targets. It requires Swift tools 6.2 or newer. Xcode consumes both libraries as a local package alongside the app.

[The package's OpenAPI input](Sources/BookieAPI/openapi.json) is a symlink to the [root contract](../../contracts/openapi.json), so both clients use the same specification. The SwiftPM build plugin runs Swift OpenAPI Generator using [openapi-generator-config.yaml](Sources/BookieAPI/openapi-generator-config.yaml) and emits public client and model types at build time. Generated Swift files live in build output.

Use `BookieAPI.makeClient(serverURL:)` to create the generated `Client`. The factory supplies URLSession transport and date decoding that accepts ISO 8601 timestamps with or without fractional seconds. The app's connection check uses the generated `getPublicEvent` operation. The package tests exercise generated operations, including `getPublicEvent` and the door check-in and undo operations, with an injected transport.

`BookieDoor` holds the door client state in `DoorStore`, an `@Observable` model over the generated client. It owns the Keychain session, Event selection, scan de-duplication, payment, undo and recovery of uncertain writes. Its tests drive it through a scripted fake API, so they need no simulator. The app target keeps the SwiftUI screens and the VisionKit scanner.

When an API route changes, run `bun run generate:api` from the repo root to update the shared contract and browser SDK. Then build the native app or run the package tests to regenerate and compile the Swift client. Include the updated root contract and browser SDK with the API change.

[Swift OpenAPI Generator documentation](https://github.com/apple/swift-openapi-generator)

## Test and format

Run the package tests from the repo root. The tests exercise the generated client and the `DoorStore` workflow using test transports and need no running API.

```sh
swift test --package-path apps/ios --only-use-versions-from-resolved-file
```

Run the same Swift formatting check as CI from the native workspace.

```sh
cd apps/ios
xcrun swift-format lint --strict --recursive Package.swift Bookie Sources Tests
```

When changing Swift dependencies, resolve them for both the standalone package and the Xcode project and commit both lockfiles. [SwiftPM lockfile](Package.resolved) · [Xcode lockfile](Bookie.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved)
