#if os(iOS)
    // ActivityKit exposes async operations on Activity without declaring it Sendable.
    @preconcurrency import ActivityKit
    import BookieDoor
    import Foundation
    import UIKit

    @MainActor
    final class DoorActivityController {
        private typealias DoorActivity = Activity<DoorActivityAttributes>

        private let store: DoorStore
        private let defaults = UserDefaults.standard
        private let ownerKey = "doorActivityOwner"

        private var ready = false
        private var foreground = false
        private var visitID: UUID?
        private var finished = false
        private var activity: DoorActivity?
        private var verifiedStart: Date?
        private var refreshTask: Task<Void, Never>?
        private var thresholdTask: Task<Void, Never>?
        private var stateTask: Task<Void, Never>?

        init(store: DoorStore) {
            self.store = store
        }

        func restore() async {
            guard UIDevice.current.userInterfaceIdiom == .phone, !ready else { return }
            let owner = defaults.dictionary(forKey: ownerKey)
            for activity in DoorActivity.activities {
                if self.activity == nil, isRunning(activity),
                    owner?["activityID"] as? String == activity.id,
                    let staffID = owner?["staffID"] as? String,
                    let status = try? await store.restoreDoorVisit(
                        eventID: activity.attributes.eventID, staffID: staffID)
                {
                    visitID = store.doorVisitID
                    observe(activity)
                    await activity.update(content(status))
                } else {
                    await activity.end(nil, dismissalPolicy: .immediate)
                }
            }
            if activity == nil { defaults.removeObject(forKey: ownerKey) }
            ready = true
            if activity == nil { refresh() }
        }

        func setForeground(_ isForeground: Bool) {
            foreground = isForeground
            if isForeground {
                refresh()
            } else {
                thresholdTask?.cancel()
            }
        }

        func refresh() {
            guard ready else { return }
            if visitID != store.doorVisitID {
                endVisit()
                visitID = store.doorVisitID
                finished = false
                verifiedStart = nil
            }
            guard let visitID, let event = store.selectedEvent, !finished else { return }

            refreshTask?.cancel()
            thresholdTask?.cancel()
            refreshTask = Task {
                if let activity, !isRunning(activity) {
                    finishActivity(activity)
                    return
                }
                guard
                    activity != nil
                        || (foreground && ActivityAuthorizationInfo().areActivitiesEnabled)
                else { return }
                if store.hasUncertainCheckIn {
                    await markStale()
                    return
                }

                do {
                    let status = try await store.readDoorStatus(eventID: event.id)
                    guard !Task.isCancelled, store.doorVisitID == visitID, !finished else { return }
                    verifiedStart = status.startsAt
                    if let activity {
                        await activity.update(content(status))
                    } else if foreground {
                        if store.didConfirmCheckIn || Date.now >= threshold(for: status.startsAt) {
                            start(eventID: event.id, status: status)
                        } else {
                            scheduleThreshold(for: status.startsAt)
                        }
                    }
                } catch {
                    guard !Task.isCancelled, store.doorVisitID == visitID, !finished else { return }
                    if case DoorEventStatusError.accessEnded = error {
                        finished = true
                        endVisit()
                    } else if activity != nil {
                        await markStale()
                    } else {
                        scheduleThreshold(for: verifiedStart ?? event.startsAt)
                    }
                }
            }
        }

        private func start(eventID: String, status: DoorEventStatus) {
            guard let staffID = store.identity?.staffId,
                let activity = try? DoorActivity.request(
                    attributes: .init(eventID: eventID), content: content(status), pushType: nil
                )
            else { return }
            defaults.set(["activityID": activity.id, "staffID": staffID], forKey: ownerKey)
            observe(activity)
        }

        private func observe(_ activity: DoorActivity) {
            self.activity = activity
            stateTask = Task {
                if !isRunning(activity) {
                    finishActivity(activity)
                    return
                }
                for await state in activity.activityStateUpdates {
                    if state == .ended || state == .dismissed {
                        finishActivity(activity)
                        return
                    }
                }
            }
        }

        private func finishActivity(_ activity: DoorActivity) {
            guard self.activity?.id == activity.id else { return }
            finished = true
            self.activity = nil
            defaults.removeObject(forKey: ownerKey)
            refreshTask?.cancel()
            thresholdTask?.cancel()
            if activity.activityState == .ended {
                Task { await activity.end(nil, dismissalPolicy: .immediate) }
            }
        }

        private func endVisit() {
            refreshTask?.cancel()
            thresholdTask?.cancel()
            stateTask?.cancel()
            if let activity {
                self.activity = nil
                defaults.removeObject(forKey: ownerKey)
                Task { await activity.end(nil, dismissalPolicy: .immediate) }
            }
        }

        private func isRunning(_ activity: DoorActivity) -> Bool {
            activity.activityState == .active || activity.activityState == .stale
        }

        private func content(_ status: DoorEventStatus) -> ActivityContent<
            DoorActivityAttributes.ContentState
        > {
            ActivityContent(
                state: .init(
                    title: status.title, startsAt: status.startsAt,
                    checkedInCount: status.checkedInCount,
                    reservedTicketCount: status.reservedTicketCount, verifiedAt: status.verifiedAt
                ),
                staleDate: status.verifiedAt.addingTimeInterval(120)
            )
        }

        private func markStale() async {
            guard let activity else { return }
            await activity.update(.init(state: activity.content.state, staleDate: .now))
        }

        private func threshold(for startsAt: Date) -> Date {
            startsAt.addingTimeInterval(-3600)
        }

        private func scheduleThreshold(for startsAt: Date) {
            let delay = threshold(for: startsAt).timeIntervalSinceNow
            guard foreground, delay > 0 else { return }
            thresholdTask = Task {
                try? await Task.sleep(for: .seconds(delay))
                guard !Task.isCancelled else { return }
                refresh()
            }
        }
    }
#endif
