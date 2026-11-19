import BookieDoor
import SwiftUI

struct EventPickerView: View {
    let store: DoorStore

    var body: some View {
        NavigationStack {
            List {
                if let notice = store.notice {
                    Label(notice, systemImage: "exclamationmark.circle")
                }
                if let error = store.eventsError {
                    Label(error, systemImage: "wifi.exclamationmark")
                        .foregroundStyle(.red)
                }
                Section {
                    ForEach(store.events, id: \.id) { event in
                        Button {
                            store.select(event)
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(event.title).font(.headline)
                                Text(DoorFormat.eventDate(event))
                                Text(event.venue).foregroundStyle(.secondary)
                            }
                        }
                        .accessibilityHint("Opens the door for this Event")
                    }
                } header: {
                    Text("Choose an Event")
                }
            }
            .overlay {
                if store.isLoadingEvents && store.events.isEmpty {
                    ProgressView()
                } else if store.events.isEmpty && store.eventsError == nil {
                    ContentUnavailableView(
                        "No Events",
                        systemImage: "calendar.badge.exclamationmark",
                        description: Text("There are no published Events you can work at.")
                    )
                }
            }
            .refreshable { await store.loadEvents() }
            .navigationTitle("Events")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Sign out") { Task { await store.signOut() } }
                }
            }
        }
    }
}
