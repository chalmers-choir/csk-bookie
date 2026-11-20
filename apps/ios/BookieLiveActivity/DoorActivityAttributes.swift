#if os(iOS)
    import ActivityKit
    import Foundation

    struct DoorActivityAttributes: ActivityAttributes {
        let eventID: String

        struct ContentState: Codable, Hashable {
            let title: String
            let startsAt: Date
            let checkedInCount: Int
            let reservedTicketCount: Int?
            let verifiedAt: Date
        }

        static let link = URL(string: "bookie-door-status://current")!
    }
#endif
