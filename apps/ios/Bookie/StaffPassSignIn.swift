import SwiftUI

struct StaffPassSignIn<Footer: View>: View {
    @Binding var code: String
    @FocusState.Binding var codeFocused: Bool
    let isSigningIn: Bool
    let notice: String?
    let error: String?
    let onSignIn: () -> Void
    @ViewBuilder let footer: () -> Footer

    @Environment(\.colorScheme) private var colorScheme

    private var palette: BookiePalette { BookiePalette(isDark: colorScheme == .dark) }
    private var canSubmit: Bool {
        !isSigningIn && !code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 30) {
                StaffPassHeader(palette: palette)

                VStack(alignment: .leading, spacing: 8) {
                    Text("Sign in for door duty")
                        .font(.largeTitle.weight(.bold))
                        .accessibilityAddTraits(.isHeader)
                    Text("Use the code your Organizer gave you.")
                        .font(.body)
                        .foregroundStyle(palette.muted)
                }

                if let notice {
                    Label(notice, systemImage: "exclamationmark.circle")
                        .font(.subheadline)
                        .foregroundStyle(palette.muted)
                }

                VStack(alignment: .leading, spacing: 14) {
                    codeEntry
                    if let error {
                        Label(
                            error,
                            systemImage: "exclamationmark.circle"
                        )
                        .font(.subheadline)
                        .foregroundStyle(palette.errorInk)
                        .accessibilityIdentifier("signInError")
                    }
                    signInButton
                    Text("Need a code? Ask your Organizer.")
                        .font(.footnote)
                        .foregroundStyle(palette.muted)
                        .padding(.top, 4)
                }

                footer()
            }
            .frame(maxWidth: 420, alignment: .leading)
            .padding(.horizontal, 24)
            .padding(.top, 24)
            .padding(.bottom, 28)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .foregroundStyle(palette.ink)
        .background(palette.paper.ignoresSafeArea())
        .tint(palette.accent)
    }

    private var codeEntry: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Volunteer sign-in code")
                .font(.subheadline.weight(.semibold))
                .accessibilityHidden(true)
            TextField(
                "Volunteer sign-in code",
                text: $code,
                prompt: Text("XXXX-XXXX-XXXX-XXXX").foregroundStyle(palette.muted)
            )
            .font(.body.monospaced())
            .textContentType(.oneTimeCode)
            #if os(iOS)
                .textInputAutocapitalization(.characters)
            #endif
            .autocorrectionDisabled()
            .focused($codeFocused)
            .submitLabel(.go)
            .onSubmit(signIn)
            .disabled(isSigningIn)
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(minHeight: 52)
            .background(
                palette.surface, in: RoundedRectangle(cornerRadius: 12)
            )
            .overlay {
                RoundedRectangle(cornerRadius: 12)
                    .strokeBorder(fieldBorder, lineWidth: codeFocused ? 2 : 1)
                    .allowsHitTesting(false)
            }
        }
    }

    private var fieldBorder: Color {
        if error != nil { return palette.errorInk }
        return codeFocused ? palette.accent : palette.border
    }

    @ViewBuilder
    private var signInButton: some View {
        if isSigningIn {
            signInLabel
        } else {
            Button(action: signIn) { signInLabel }
                .buttonStyle(.plain)
                .disabled(!canSubmit)
        }
    }

    private var signInLabel: some View {
        HStack(spacing: 9) {
            if isSigningIn {
                ProgressView()
                    .tint(.white)
                    .accessibilityHidden(true)
            }
            Text(isSigningIn ? "Signing in…" : "Sign in")
                .font(.body.weight(.semibold))
        }
        .foregroundStyle(canSubmit || isSigningIn ? .white : palette.muted)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, minHeight: 52)
        .background(
            canSubmit || isSigningIn ? palette.indigo : palette.accent.opacity(0.12),
            in: RoundedRectangle(cornerRadius: 12)
        )
    }

    private func signIn() {
        guard canSubmit else { return }
        codeFocused = false
        onSignIn()
    }
}

#if DEBUG && os(iOS)
    private struct StaffPassPreview: View {
        enum Scenario {
            case empty, keyboard, loading, error
        }

        @State private var code: String
        @State private var isSigningIn: Bool
        @State private var error: String?
        @FocusState private var codeFocused: Bool
        let scenario: Scenario

        init(_ scenario: Scenario) {
            self.scenario = scenario
            _code = State(
                initialValue: scenario == .loading || scenario == .error
                    ? "7K2M-P4WX-9V3A-R6D8" : "")
            _isSigningIn = State(initialValue: scenario == .loading)
            _error = State(
                initialValue: scenario == .error
                    ? "That sign-in code isn't valid. Check it with the Organizer." : nil)
        }

        var body: some View {
            StaffPassSignIn(
                code: $code, codeFocused: $codeFocused, isSigningIn: isSigningIn,
                notice: nil, error: error, onSignIn: simulateSignIn
            ) {
                EmptyView()
            }
            .defaultFocus($codeFocused, scenario == .keyboard)
            .task {
                guard scenario == .keyboard else { return }
                try? await Task.sleep(for: .milliseconds(900))
                guard !Task.isCancelled else { return }
                codeFocused = true
            }
        }

        private func simulateSignIn() {
            error = nil
            isSigningIn = true
            Task {
                try? await Task.sleep(for: .milliseconds(950))
                isSigningIn = false
                error = "That sign-in code isn't valid. Check it with the Organizer."
            }
        }
    }

    #Preview("Empty") { StaffPassPreview(.empty) }
    #Preview("Keyboard (Run Live)") { StaffPassPreview(.keyboard) }
    #Preview("Loading") { StaffPassPreview(.loading) }
    #Preview("Error") { StaffPassPreview(.error) }
#endif
