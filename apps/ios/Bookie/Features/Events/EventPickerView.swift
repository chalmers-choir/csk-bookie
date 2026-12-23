import BookieDoor
import SwiftUI

struct EventPickerView: View {
    let store: DoorStore
    @Environment(\.colorScheme) private var colorScheme

    private var palette: BookiePalette { BookiePalette(isDark: colorScheme == .dark) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                StaffPassHeader(palette: palette)
                heading

                if let notice = store.notice {
                    Label(notice, systemImage: "exclamationmark.circle")
                        .font(.subheadline)
                        .foregroundStyle(palette.muted)
                }
                if let error = store.eventsError {
                    VStack(alignment: .leading, spacing: 8) {
                        Label(error, systemImage: "wifi.exclamationmark")
                            .foregroundStyle(palette.errorInk)
                        Button("Try again") { Task { await store.loadEvents() } }
                            .disabled(store.isLoadingEvents)
                    }
                    .font(.subheadline)
                }

                if store.events.isEmpty {
                    if store.isLoadingEvents {
                        ProgressView("Loading Events…")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 24)
                    } else if store.eventsError == nil {
                        ContentUnavailableView(
                            "No Events",
                            systemImage: "calendar.badge.exclamationmark",
                            description: Text("There are no published Events you can work at.")
                        )
                    }
                } else {
                    LazyVStack(spacing: 12) {
                        ForEach(store.events, id: \.id) { event in
                            eventButton(event)
                        }
                    }
                }
            }
            .frame(maxWidth: 420, alignment: .leading)
            .padding(.horizontal, 24)
            .padding(.top, 24)
            .padding(.bottom, 28)
            .frame(maxWidth: .infinity)
        }
        .refreshable { await store.loadEvents() }
        .foregroundStyle(palette.ink)
        .background(palette.paper.ignoresSafeArea())
        .tint(palette.accent)
    }

    private var heading: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                title
                    .fixedSize(horizontal: true, vertical: false)
                    .frame(maxWidth: .infinity, alignment: .leading)
                signOutButton.fixedSize(horizontal: true, vertical: false)
            }
            VStack(alignment: .leading, spacing: 4) {
                title
                signOutButton
            }
        }
    }

    private var title: some View {
        Text("Choose an Event")
            .font(.largeTitle.weight(.bold))
            .accessibilityAddTraits(.isHeader)
    }

    private var signOutButton: some View {
        Button {
            Task { await store.signOut() }
        } label: {
            Text("Sign out")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(palette.accent)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func eventButton(_ event: DoorEvent) -> some View {
        Button {
            store.select(event)
        } label: {
            HStack(spacing: 16) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(event.title)
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(palette.ink)
                    Text(DoorFormat.eventDate(event))
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(palette.accent)
                    Text(event.venue)
                        .font(.subheadline)
                        .foregroundStyle(palette.muted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "chevron.forward")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(palette.accent)
                    .accessibilityHidden(true)
            }
            .padding(16)
            .background(palette.surface, in: RoundedRectangle(cornerRadius: 12))
            .overlay {
                RoundedRectangle(cornerRadius: 12)
                    .strokeBorder(palette.border.opacity(0.65))
                    .allowsHitTesting(false)
            }
            .contentShape(RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens the door for this Event")
    }
}
