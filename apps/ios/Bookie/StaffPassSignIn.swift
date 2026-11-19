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

    private var isDark: Bool { colorScheme == .dark }
    private var paper: Color {
        isDark
            ? Color(red: 0.08, green: 0.08, blue: 0.15) : Color(red: 0.98, green: 0.98, blue: 1)
    }
    private var ink: Color {
        isDark
            ? Color(red: 0.95, green: 0.94, blue: 1) : Color(red: 0.13, green: 0.14, blue: 0.27)
    }
    private var muted: Color {
        isDark
            ? Color(red: 0.74, green: 0.72, blue: 0.83)
            : Color(red: 0.35, green: 0.34, blue: 0.47)
    }
    private var indigo: Color { Color(red: 0.23, green: 0.20, blue: 0.58) }
    private var lavender: Color { Color(red: 0.85, green: 0.82, blue: 0.99) }
    private var accent: Color { isDark ? lavender : indigo }
    private var errorInk: Color {
        isDark
            ? Color(red: 1, green: 0.66, blue: 0.71) : Color(red: 0.64, green: 0.13, blue: 0.22)
    }
    private var canSubmit: Bool {
        !isSigningIn && !code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 30) {
                staffPass

                VStack(alignment: .leading, spacing: 8) {
                    Text("Sign in for door duty")
                        .font(.largeTitle.weight(.bold))
                        .accessibilityAddTraits(.isHeader)
                    Text("Use the code your Organizer gave you.")
                        .font(.body)
                        .foregroundStyle(muted)
                }

                if let notice {
                    Label(notice, systemImage: "exclamationmark.circle")
                        .font(.subheadline)
                        .foregroundStyle(muted)
                }

                VStack(alignment: .leading, spacing: 14) {
                    codeEntry
                    if let error {
                        Label(
                            error,
                            systemImage: "exclamationmark.circle"
                        )
                        .font(.subheadline)
                        .foregroundStyle(errorInk)
                        .accessibilityIdentifier("signInError")
                    }
                    signInButton
                    Text("Need a code? Ask your Organizer.")
                        .font(.footnote)
                        .foregroundStyle(muted)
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
        .foregroundStyle(ink)
        .background(paper.ignoresSafeArea())
        .tint(accent)
    }

    private var staffPass: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                Text("CSK Bookie")
                    .font(.title2.weight(.bold))
                    .foregroundStyle(.white)
                Text("Chalmers Sångkör")
                    .font(.subheadline)
                    .foregroundStyle(lavender)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 22)
            .padding(.vertical, 22)

            Image(systemName: "ticket")
                .font(.title2.weight(.medium))
                .foregroundStyle(lavender)
                .frame(width: 72)
                .frame(maxHeight: .infinity)
                .overlay(alignment: .leading) {
                    UnevenRoundedRectangle()
                        .strokeBorder(
                            lavender.opacity(0.55),
                            style: StrokeStyle(lineWidth: 1, dash: [3, 4])
                        )
                        .frame(width: 1)
                }
                .overlay(alignment: .topLeading) {
                    Circle().fill(paper).frame(width: 13, height: 13).offset(x: -6, y: -7)
                }
                .overlay(alignment: .bottomLeading) {
                    Circle().fill(paper).frame(width: 13, height: 13).offset(x: -6, y: 7)
                }
                .accessibilityHidden(true)
        }
        .fixedSize(horizontal: false, vertical: true)
        .background(indigo, in: RoundedRectangle(cornerRadius: 20))
        .clipShape(.rect(cornerRadius: 20))
        .accessibilityElement(children: .combine)
    }

    private var codeEntry: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Volunteer sign-in code")
                .font(.subheadline.weight(.semibold))
                .accessibilityHidden(true)
            TextField(
                "Volunteer sign-in code",
                text: $code,
                prompt: Text("XXXX-XXXX-XXXX-XXXX").foregroundStyle(muted)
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
                isDark ? .white.opacity(0.06) : .white, in: RoundedRectangle(cornerRadius: 12)
            )
            .overlay {
                RoundedRectangle(cornerRadius: 12)
                    .strokeBorder(fieldBorder, lineWidth: codeFocused ? 2 : 1)
                    .allowsHitTesting(false)
            }
        }
    }

    private var fieldBorder: Color {
        if error != nil { return errorInk }
        return codeFocused ? accent : muted.opacity(0.55)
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
        .foregroundStyle(canSubmit || isSigningIn ? .white : muted)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, minHeight: 52)
        .background(
            canSubmit || isSigningIn ? indigo : accent.opacity(0.12),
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
