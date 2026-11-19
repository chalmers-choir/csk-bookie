# CSK Bookie native workspace

The SwiftUI app targets iOS 17 and macOS 14. It links the local `BookieAPI` Swift package, which can also be built and tested independently. The app's first screen checks API liveness.

## Run the app

Use Xcode 27.2 to match [Native CI](../../.github/workflows/native.yml). Open [Bookie.xcodeproj](Bookie.xcodeproj) and run the shared **Bookie** scheme on an iPhone or iPad simulator, or select **My Mac**. Approve the Swift OpenAPI Generator plugin if Xcode prompts on the first build.

Start the local API using the [repo setup](../../README.md#run-locally), then select **Check API connection** in the app. The scheme sets `BOOKIE_API_BASE_URL` to `http://localhost:3000`, which works for the simulator and the Mac app. For a hosted API or a physical device, set the variable to your HTTPS server origin under **Run → Arguments** in the scheme. Pass the origin without a path because generated operations already include `/api`.

## Swift package and OpenAPI

[Package.swift](Package.swift) defines the `BookieAPI` library and the `BookieAPITests` target. It requires Swift tools 6.2 or newer. Xcode consumes the library as a local package alongside the app.

[The package's OpenAPI input](Sources/BookieAPI/openapi.json) is a symlink to the [root contract](../../contracts/openapi.json), so both clients use the same specification. The SwiftPM build plugin runs Swift OpenAPI Generator using [openapi-generator-config.yaml](Sources/BookieAPI/openapi-generator-config.yaml) and emits public client and model types at build time. Generated Swift files live in build output.

Use `BookieAPI.makeClient(serverURL:)` to create the generated `Client`. The factory supplies URLSession transport and date decoding that accepts ISO 8601 timestamps with or without fractional seconds. The app uses the generated `getHealth()` operation. The package tests exercise generated operations, including `getPublicEvent` and the door check-in and undo operations, with an injected transport.

When an API route changes, run `bun run generate:api` from the repo root to update the shared contract and browser SDK. Then build the native app or run the package tests to regenerate and compile the Swift client. Include the updated root contract and browser SDK with the API change.

[Swift OpenAPI Generator documentation](https://github.com/apple/swift-openapi-generator)

## Test and format

Run the package tests from the repo root. The tests exercise the generated event request and response decoding using a test transport and need no running API.

```sh
swift test --package-path apps/ios --only-use-versions-from-resolved-file
```

Run the same Swift formatting check as CI from the native workspace.

```sh
cd apps/ios
xcrun swift-format lint --strict --recursive Package.swift Bookie Sources Tests
```

When changing Swift dependencies, resolve them for both the standalone package and the Xcode project and commit both lockfiles. [SwiftPM lockfile](Package.resolved) · [Xcode lockfile](Bookie.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved)
