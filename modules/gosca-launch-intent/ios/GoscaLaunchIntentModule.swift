import Foundation
import ExpoModulesCore
import MetricKit
import Darwin

// OS가 나중에 보내는 이전 보고서에는 사용자 데이터가 있을 수 있다.
// 원문, 메모리 주소, 콜스택과 예외 문자열은 앱 저장소와 브리지에 남기지 않는다.
private final class ScreenDiagnostics: NSObject, MXMetricManagerSubscriber {
  private let queue = DispatchQueue(label: "kr.co.gosca.screen-diagnostics")
  private let defaultsKey = "gosca.screen.ios.classifications.v1"
  private var subscribed = false

  func subscribe() {
    // 같은 구독자를 여러 번 등록하지 않는다.
    let add = queue.sync { () -> Bool in
      if subscribed { return false }
      subscribed = true
      return true
    }
    if add { MXMetricManager.shared.add(self) }
  }

  func stop() {
    if queue.sync(execute: { subscribed }) { MXMetricManager.shared.remove(self) }
  }

  private func category(_ crash: MXCrashDiagnostic) -> String {
    let reason = crash.terminationReason?.lowercased() ?? ""
    if reason.contains("8badf00d") || reason.contains("watchdog") { return "watchdog" }
    switch crash.signal?.int32Value ?? 0 {
    case SIGSEGV, SIGBUS: return "badaccess"
    case SIGABRT: return "abort"
    case SIGTRAP: return "trap"
    default: return "crash"
    }
  }

  func didReceive(_ payloads: [MXDiagnosticPayload]) {
    queue.sync {
      let now = Date().timeIntervalSince1970
      var pending = UserDefaults.standard.array(forKey: defaultsKey) as? [[String: String]] ?? []
      for payload in payloads {
        for crash in payload.crashDiagnostics ?? [] {
          pending.append(["category": category(crash), "at": String(now)])
        }
        for _ in payload.hangDiagnostics ?? [] {
          pending.append(["category": "hang", "at": String(now)])
        }
      }
      UserDefaults.standard.set(Array(pending.suffix(12)), forKey: defaultsKey)
    }
  }

  func drain() -> [String] {
    queue.sync {
      let defaults = UserDefaults.standard
      let items = defaults.array(forKey: defaultsKey) as? [[String: String]] ?? []
      if !items.isEmpty { defaults.removeObject(forKey: defaultsKey) }
      let now = Date().timeIntervalSince1970
      return items.compactMap { item in
        guard let at = Double(item["at"] ?? ""), at <= now, now-at < 86400 else { return nil }
        return item["category"]
      }
    }
  }
}

public class GoscaLaunchIntentModule: Module {
  private let diagnostics = ScreenDiagnostics()
  public func definition() -> ModuleDefinition {
    Name("GoscaLaunchIntent")
    Function("launchedFromHistory") { false }
    AsyncFunction("drainDiagnostics") { () -> [String] in
      self.diagnostics.subscribe()
      return self.diagnostics.drain()
    }
    OnDestroy { self.diagnostics.stop() }
  }
}
