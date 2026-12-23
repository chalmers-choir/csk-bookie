# CSK Bookie native workspace

The SwiftUI app targets iOS 17 and macOS 14. It links the local `BookieAPI` and `BookieDoor` Swift package libraries, which can also be built and tested independently. The app runs the staff door: CSK Hub, volunteer or seeded sign-in, Event selection, QR scanning, Find Booking, Door payment and undo.

## Organizer workflows

Search by title or venue, then open an Event to manage shared details, Subchoirs, Location, artwork, pricing, discounts and publication. Performance times use the selected time zone. Discount deadlines use Stockholm time. The Payments screen lists guest attempts and isolated test payments. Hosted checkout opens externally. Return to the app to refresh the status. The scanner remains available from Door.

## Run the app

Use Xcode 27.2. Open [Bookie.xcodeproj](Bookie.xcodeproj) and run the shared **Bookie** scheme on an iPhone or iPad simulator. The Mac build does not compile at the moment ([#146](https://github.com/chalmers-choir/csk-bookie/issues/146)). Approve the Swift OpenAPI Generator plugin if Xcode prompts on the first build.

Start the local API using the [repo setup](../../README.md#run-it-locally), then expand **Developer tools** on the Debug sign-in screen and select **Check API connection**. The check reads the seeded `winter-concert` Event through the generated client. Debug builds embed the API origin from [Debug.xcconfig](Bookie/Debug.xcconfig), which defaults to `http://localhost:3000` for the simulator and the Mac app. Set `BOOKIE_API_ORIGIN` explicitly for Release builds.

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

### Sign in with CSK Hub

Point the app’s `BOOKIE_API_ORIGIN` build setting at the same HTTPS Bookie origin configured on the server. Once [Hub sign-in is configured](../../deploy/README.md#enable-csk-hub-sign-in), **Sign in with CSK Hub** opens the system authentication sheet and returns eligible Organizers to the Event picker. The app stores the four-hour Bookie session in Keychain. Use `BOOKIE_API_ORIGIN` as an Xcode build setting for Release builds.

### Try the door flow

With [local sign-in](../../docs/development.md#sign-in-as-staff-locally) on, use **Developer tools** in the Debug app to sign in as seeded Door Staff or Organizer. To try volunteer sign-in, issue a Volunteer sign-in code from staff web. The app stores the session in the device’s Keychain.

On an iPhone with an A12 chip or newer, try scanning a Ticket, scanning it again, and recording Door payment for an unpaid Booking before checking in a Ticket. Use Find Booking for manual Check-in and undo. Find Booking is also available in the simulator, on Mac, and when camera access is off.

For a connectivity check, interrupt the connection during a Check-in and restore it. Bookie shows **Not confirmed** while it waits and retries the same action on reconnect. Turn on VoiceOver to hear the scan results announced.

### Verify the scanner control

On an iPhone with an Action button and iOS 18 or later, open **Settings → Action Button**, choose **Controls**, and select **Open Bookie Scanner**. Add the same control from the Control Center gallery.

- Select an Event, open Find Booking, and return to the Home Screen. Hold the Action button and confirm Bookie returns to the Ticket scanner.
- Force-quit Bookie with the Event still selected. Use the Control Center button and confirm the scanner opens for the same Event.
- Exit the Event and try the control again to reach the Event picker. Sign out and try again to reach sign-in.
- With an Event selected, turn off Bookie's camera permission in Settings and invoke the control. Confirm it opens Find Booking.

### Recover local network access

If the check can't reach the API, it shows the URL loading error.

- **Permission denied.** Open **Settings → Privacy & Security → Local Network** and turn on **CSK Bookie**. If the app isn't listed, delete it, reinstall from Xcode and allow access when prompted. [Local network privacy](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)
- **Host not found or timeout.** Check that both devices share the Wi-Fi network. Open `http://<mac-hostname>.local:3000/api/health` in Safari on the iPhone. If it fails, check `API_HOST` and the macOS firewall.
- **"Set BOOKIE_API_ORIGIN" message.** The embedded origin is missing or malformed, or it contains a path. Usually the `//` escape is missing. Fix `Local.xcconfig` and rebuild.

## Swift package and OpenAPI

[Package.swift](Package.swift) defines the `BookieAPI` and `BookieDoor` libraries and their `BookieAPITests` and `BookieDoorTests` targets. It requires Swift tools 6.2 or newer. Xcode consumes both libraries as a local package alongside the app.

[The package's OpenAPI input](Sources/BookieAPI/openapi.json) is a symlink to the [root contract](../../contracts/openapi.json), so both clients use the same specification. The SwiftPM build plugin runs Swift OpenAPI Generator using [openapi-generator-config.yaml](Sources/BookieAPI/openapi-generator-config.yaml) and emits public client and model types at build time. Generated Swift files live in build output.

Use `BookieAPI.makeClient(serverURL:)` to create the generated `Client`. The factory supplies URLSession transport and date decoding that accepts ISO 8601 timestamps with or without fractional seconds. The app's connection check uses the generated `getPublicEvent` operation. The package tests exercise generated operations, including `getPublicEvent` and the door check-in and undo operations, with an injected transport.

`BookieDoor` holds the door client state in `DoorStore`, an `@Observable` model over the generated client. It owns the Keychain session, Event selection, scan de-duplication, payment, undo and recovery of uncertain writes. Its tests drive it through a scripted fake API, so they need no simulator. The app target keeps the SwiftUI screens and the VisionKit scanner, grouped like the web app's features:

| Folder                                                  | Holds                                               |
| ------------------------------------------------------- | --------------------------------------------------- |
| [Bookie/App](Bookie/App/)                               | The app entry point and shared styling              |
| [Bookie/Features/Auth](Bookie/Features/Auth/)           | Hub, volunteer and fixture sign-in                  |
| [Bookie/Features/Events](Bookie/Features/Events/)       | Event selection                                     |
| [Bookie/Features/Door](Bookie/Features/Door/)           | Scanner, result card, haptics and the Live Activity |
| [Bookie/Features/Bookings](Bookie/Features/Bookings/)   | Find Booking and the Booking detail                 |
| [Bookie/Features/Organizer](Bookie/Features/Organizer/) | Event management, payments and Door Staff grants    |

Add a Swift file to the matching group in Xcode so the project file stays in step.

When an API route changes, run `bun run generate:api` from the repo root to update the shared contract and browser SDK. Then build the native app or run the package tests to regenerate and compile the Swift client. Include the updated root contract and browser SDK with the API change.

[Swift OpenAPI Generator documentation](https://github.com/apple/swift-openapi-generator)

## Test and format

CI does not build or test the native app, so run these checks and an iPhone Simulator build locally before merging a change to `apps/ios` or the contract. Run the package tests from the repo root. The tests exercise the generated client and the `DoorStore` workflow using test transports and need no running API.

```sh
swift test --package-path apps/ios --only-use-versions-from-resolved-file
```

Check Swift formatting from the native workspace.

```sh
cd apps/ios
xcrun swift-format lint --strict --recursive Package.swift Bookie Sources Tests
```

When changing Swift dependencies, resolve them for both the standalone package and the Xcode project and commit both lockfiles. [SwiftPM lockfile](Package.resolved) · [Xcode lockfile](Bookie.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved)
