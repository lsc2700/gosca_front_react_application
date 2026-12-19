import ActivityKit
import ExpoModulesCore
import Foundation

/// 이용 현황 라이브 액티비티를 앱에서 시작·갱신·종료하고, 서버 발송용 토큰을 JS 로 넘긴다.
/// iOS 16.2 미만은 아무것도 하지 않는다(앱 최소 버전 15.1).
public class GoscaLiveActivityModule: Module {
  /// 아래 두 값은 메인 액터(@MainActor 함수)에서만 읽고 쓴다.
  private var observeTasks: [Task<Void, Never>] = []
  private var watchedActivityIds = Set<String>()

  public func definition() -> ModuleDefinition {
    Name("GoscaLiveActivity")
    Events("onPushToStartToken", "onActivityToken")

    Function("isSupported") { () -> Bool in
      if #available(iOS 16.2, *) {
        return ActivityAuthorizationInfo().areActivitiesEnabled
      }
      return false
    }

    /// 같은 지점 카드가 있으면 갱신, 다른 지점 카드는 닫고 새로 연다.
    AsyncFunction("start") { (pstore: String, state: [String: Any]) async throws -> Void in
      guard #available(iOS 16.2, *) else { return }
      try await self.startOrUpdate(pstore: pstore, raw: state)
    }

    /// 그 지점 카드만 갱신한다. 지점을 모르면 카드가 하나뿐일 때만 갱신한다(다른 지점 카드를 덮지 않게).
    AsyncFunction("update") { (pstore: String?, state: [String: Any]) async throws -> Void in
      guard #available(iOS 16.2, *) else { return }
      let content = try Self.decodeState(state)
      // 끝났지만 화면에 남은 카드(.ended·.dismissed)는 갱신해도 반영되지 않으므로 고르지 않는다
      let all = Activity<GoscaUseAttributes>.activities.filter { Self.isLive($0) }
      let targets: [Activity<GoscaUseAttributes>]
      if let pstore, !pstore.isEmpty {
        targets = all.filter { $0.attributes.pstore == pstore }
      } else {
        targets = all.count == 1 ? all : []
      }
      for activity in targets {
        await activity.update(ActivityContent(state: content, staleDate: Self.staleDate(content)))
      }
    }

    /// pstore 를 주면 그 지점 카드만, nil 이면 모두 닫는다.
    AsyncFunction("end") { (pstore: String?) async -> Void in
      guard #available(iOS 16.2, *) else { return }
      for activity in Activity<GoscaUseAttributes>.activities
      where pstore == nil || activity.attributes.pstore == pstore {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
    }

    OnStartObserving {
      Task { @MainActor in self.startObserving() }
    }

    OnStopObserving {
      Task { @MainActor in self.stopObserving() }
    }
  }

  @available(iOS 16.2, *)
  private func startOrUpdate(pstore: String, raw: [String: Any]) async throws {
    let content = try Self.decodeState(raw)
    let activityContent = ActivityContent(state: content, staleDate: Self.staleDate(content))
    await Self.endAll(except: pstore)
    let same = Activity<GoscaUseAttributes>.activities.filter { $0.attributes.pstore == pstore }
    if let current = same.first(where: { Self.isLive($0) }) {
      // 같은 지점 카드가 여럿이면(서버 push-to-start 와 앱 start 가 겹침) 갱신하는 한 장만 남긴다
      await Self.endAll(exceptId: current.id)
      await current.update(activityContent)
      return
    }
    // 서버가 끝낸 같은 지점 카드가 화면에 남아 있으면 바로 닫고 새 이용 카드를 연다(갱신은 끝난 카드에 반영되지 않음)
    for ended in same {
      await ended.end(nil, dismissalPolicy: .immediate)
    }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
    let activity = try Activity.request(
      attributes: GoscaUseAttributes(pstore: pstore),
      content: activityContent,
      pushType: .token
    )
    await watchActivityToken(activity)
  }

  /// 진행 중인 카드인지(.active·.stale). 끝났지만 화면에 남은 카드는 아니다.
  @available(iOS 16.2, *)
  private static func isLive(_ activity: Activity<GoscaUseAttributes>) -> Bool {
    switch activity.activityState {
    case .active, .stale:
      return true
    default:
      return false
    }
  }

  @available(iOS 16.2, *)
  private static func endAll(except pstore: String?) async {
    for activity in Activity<GoscaUseAttributes>.activities where activity.attributes.pstore != pstore {
      await activity.end(nil, dismissalPolicy: .immediate)
    }
  }

  /// 이 카드 한 장만 남기고 모두 닫는다
  @available(iOS 16.2, *)
  private static func endAll(exceptId id: String) async {
    for activity in Activity<GoscaUseAttributes>.activities where activity.id != id {
      await activity.end(nil, dismissalPolicy: .immediate)
    }
  }

  @available(iOS 16.1, *)
  private static func decodeState(_ raw: [String: Any]) throws -> GoscaUseAttributes.ContentState {
    let data = try JSONSerialization.data(withJSONObject: raw)
    return try JSONDecoder().decode(GoscaUseAttributes.ContentState.self, from: data)
  }

  /// 끝난 뒤 30분이 지나면 시스템이 낡은 카드로 표시한다.
  @available(iOS 16.1, *)
  private static func staleDate(_ state: GoscaUseAttributes.ContentState) -> Date? {
    guard let end = state.endAt else { return nil }
    return Date(timeIntervalSince1970: end + 30 * 60)
  }

  @MainActor
  private func startObserving() {
    guard #available(iOS 16.2, *) else { return }
    stopObserving()
    if #available(iOS 17.2, *) {
      observeTasks.append(Task { @MainActor [weak self] in
        for await data in Activity<GoscaUseAttributes>.pushToStartTokenUpdates {
          self?.sendEvent("onPushToStartToken", ["kind": "START", "token": Self.hex(data)])
        }
      })
    }
    for activity in Activity<GoscaUseAttributes>.activities {
      watchActivityToken(activity)
    }
    // 서버 push-to-start 로 앱 밖에서 시작된 카드도 토큰을 받는다.
    // 카드는 한 장만 둔다(앱 start 와 같은 규칙): 새 카드가 생기면 다른 지점 카드도, 같은 지점의 다른 카드도 닫아,
    // 토큰 릴레이가 하나만 들고 있는 ACTIVITY 토큰이 화면에 남은 그 카드를 가리키게 한다(옛 카드가 옛 시각으로 남지 않게).
    observeTasks.append(Task { @MainActor [weak self] in
      for await activity in Activity<GoscaUseAttributes>.activityUpdates {
        await Self.endAll(exceptId: activity.id)
        self?.watchActivityToken(activity)
      }
    })
  }

  @MainActor
  private func stopObserving() {
    observeTasks.forEach { $0.cancel() }
    observeTasks.removeAll()
    watchedActivityIds.removeAll()
  }

  @available(iOS 16.2, *)
  @MainActor
  private func watchActivityToken(_ activity: Activity<GoscaUseAttributes>) {
    guard !watchedActivityIds.contains(activity.id) else { return }
    watchedActivityIds.insert(activity.id)
    let pstore = activity.attributes.pstore
    observeTasks.append(Task { @MainActor [weak self] in
      for await data in activity.pushTokenUpdates {
        self?.sendEvent("onActivityToken", [
          "kind": "ACTIVITY",
          "token": Self.hex(data),
          "pstore": pstore,
        ])
      }
    })
  }

  private static func hex(_ data: Data) -> String {
    data.map { String(format: "%02x", $0) }.joined()
  }
}
