import ActivityKit
import OsirisCore

/// One thing followed in the Dynamic Island and on the Lock Screen.
struct FollowAttributes: ActivityAttributes {
    typealias ContentState = FollowState
    var title: String
    var kind: FollowKind
}
