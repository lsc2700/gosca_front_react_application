import ActivityKit
import SwiftUI
import WidgetKit

/// 이용 현황 라이브 액티비티 화면 (기획 5-1, 약속 8-3).
/// 게이지·시계는 Text(timerInterval:)·ProgressView(timerInterval:) 로 기기가 직접 줄인다.
/// 색은 그릴 때의 남은 비율로 정한다(30% 초과 파랑, 10~30% 주황, 10% 미만 빨강). 서버·앱 갱신 때 다시 칠해진다.
struct GoscaUseLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: GoscaUseAttributes.self) { context in
      GoscaUseLockScreenView(state: context.state)
        .padding(16)
        .activityBackgroundTint(Color.black.opacity(0.75))
        .activitySystemActionForegroundColor(Color.white)
        .widgetURL(GoscaLive.url(pstore: context.attributes.pstore))
    } dynamicIsland: { context in
      let state = context.state
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Text(GoscaLive.seatText(state))
            .font(.headline)
            .lineLimit(1)
        }
        DynamicIslandExpandedRegion(.trailing) {
          GoscaLiveTimerText(state: state)
            .font(.headline.monospacedDigit())
            .foregroundColor(GoscaLive.color(state))
            .multilineTextAlignment(.trailing)
            .frame(maxWidth: 90)
        }
        DynamicIslandExpandedRegion(.center) {
          Text(GoscaLive.stateText(state))
            .font(.subheadline)
            .foregroundColor(GoscaLive.color(state))
        }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 6) {
            GoscaLiveGauge(state: state)
            Text(GoscaLive.detailText(state))
              .font(.caption)
              .foregroundColor(.secondary)
              .lineLimit(1)
          }
        }
      } compactLeading: {
        Text(GoscaLive.compactStateText(state))
          .font(.caption2)
          .foregroundColor(GoscaLive.color(state))
      } compactTrailing: {
        GoscaLiveTimerText(state: state)
          .font(.caption2.monospacedDigit())
          .frame(maxWidth: 52)
      } minimal: {
        GoscaLiveMinimal(state: state)
      }
      .widgetURL(GoscaLive.url(pstore: context.attributes.pstore))
      .keylineTint(GoscaLive.color(state))
    }
  }
}

/// 잠금화면 카드
struct GoscaUseLockScreenView: View {
  let state: GoscaUseAttributes.ContentState

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Text(GoscaLive.seatText(state))
          .font(.headline)
          .foregroundColor(.white)
        Text(GoscaLive.stateText(state))
          .font(.subheadline.bold())
          .foregroundColor(GoscaLive.color(state))
        Spacer()
        GoscaLiveTimerText(state: state)
          .font(.title3.monospacedDigit().bold())
          .foregroundColor(.white)
          .multilineTextAlignment(.trailing)
          .frame(maxWidth: 110)
      }
      GoscaLiveGauge(state: state)
      Text(GoscaLive.detailText(state))
        .font(.caption)
        .foregroundColor(.white.opacity(0.8))
        .lineLimit(2)
      if !state.storeName.isEmpty {
        Text(state.storeName)
          .font(.caption2)
          .foregroundColor(.white.opacity(0.6))
      }
    }
  }
}

/// 남은 시간(거꾸로) 또는 오늘 이용 시간(앞으로)
struct GoscaLiveTimerText: View {
  let state: GoscaUseAttributes.ContentState

  var body: some View {
    if let end = GoscaLive.endDate(state) {
      if end > Date() {
        Text(timerInterval: Date()...end, countsDown: true)
      } else {
        Text("0:00")
      }
    } else {
      Text(GoscaLive.elapsedFrom(state), style: .timer)
    }
  }
}

/// HP 게이지: 시작~끝 사이 남은 비율이 기기에서 저절로 줄어든다.
struct GoscaLiveGauge: View {
  let state: GoscaUseAttributes.ContentState

  var body: some View {
    if let range = GoscaLive.range(state) {
      ProgressView(timerInterval: range, countsDown: true) {
        EmptyView()
      } currentValueLabel: {
        EmptyView()
      }
      .progressViewStyle(.linear)
      .tint(GoscaLive.color(state))
    }
  }
}

struct GoscaLiveMinimal: View {
  let state: GoscaUseAttributes.ContentState

  var body: some View {
    if let range = GoscaLive.range(state) {
      ProgressView(timerInterval: range, countsDown: true) {
        EmptyView()
      } currentValueLabel: {
        EmptyView()
      }
      .progressViewStyle(.circular)
      .tint(GoscaLive.color(state))
    } else {
      Image(systemName: "chair.fill")
        .foregroundColor(GoscaLive.color(state))
    }
  }
}

enum GoscaLive {
  static let blue = Color(red: 0x25 / 255, green: 0x63 / 255, blue: 0xEB / 255)
  static let orange = Color(red: 0xF5 / 255, green: 0x9E / 255, blue: 0x0B / 255)
  static let red = Color(red: 0xDC / 255, green: 0x26 / 255, blue: 0x26 / 255)

  static func endDate(_ s: GoscaUseAttributes.ContentState) -> Date? {
    guard let end = s.endAt else { return nil }
    return Date(timeIntervalSince1970: end)
  }

  static func range(_ s: GoscaUseAttributes.ContentState) -> ClosedRange<Date>? {
    guard let end = s.endAt, end > s.startAt else { return nil }
    return Date(timeIntervalSince1970: s.startAt)...Date(timeIntervalSince1970: end)
  }

  static func elapsedFrom(_ s: GoscaUseAttributes.ContentState) -> Date {
    Date(timeIntervalSince1970: s.todayStartAt ?? s.startAt)
  }

  /// 남은 비율 0~1. 끝 시각이 없으면 nil.
  static func ratio(_ s: GoscaUseAttributes.ContentState, now: Date = Date()) -> Double? {
    guard let end = s.endAt else { return nil }
    guard end > s.startAt else { return now.timeIntervalSince1970 < end ? 1 : 0 }
    let r = (end - now.timeIntervalSince1970) / (end - s.startAt)
    return min(1, max(0, r))
  }

  static func color(_ s: GoscaUseAttributes.ContentState) -> Color {
    guard let r = ratio(s) else { return blue }
    if r > 0.3 { return blue }
    if r >= 0.1 { return orange }
    return red
  }

  static func seatText(_ s: GoscaUseAttributes.ContentState) -> String {
    s.seat.isEmpty ? "좌석" : s.seat
  }

  static func stateText(_ s: GoscaUseAttributes.ContentState) -> String {
    switch s.state {
    case "WAITING": return "입실 대기"
    case "END": return "이용 종료"
    default: return "이용 중"
    }
  }

  static func compactStateText(_ s: GoscaUseAttributes.ContentState) -> String {
    s.state == "WAITING" ? "대기" : "이용"
  }

  static func detailText(_ s: GoscaUseAttributes.ContentState) -> String {
    if s.state == "WAITING" {
      return "키오스크에서 입실하지 않으면 자동 퇴실돼요"
    }
    var parts: [String] = []
    let since = s.todayStartAt ?? s.startAt
    let minutes = max(0, Int((Date().timeIntervalSince1970 - since) / 60))
    if minutes > 0 {
      parts.append("오늘 \(duration(minutes))째")
    }
    if let end = endDate(s) {
      let f = DateFormatter()
      f.locale = Locale(identifier: "ko_KR")
      f.dateFormat = "HH:mm"
      parts.append("\(f.string(from: end)) 종료")
    } else if !s.passName.isEmpty {
      parts.append(s.passName)
    }
    return parts.isEmpty ? "이용 중" : parts.joined(separator: " · ")
  }

  static func duration(_ minutes: Int) -> String {
    let h = minutes / 60
    let m = minutes % 60
    if h == 0 { return "\(m)분" }
    return m == 0 ? "\(h)시간" : "\(h)시간 \(m)분"
  }

  /// 누르면 `<scheme>://live?pstore=<pstore>`. 약속은 goscauser:// 이지만 앱 변형마다 등록된 scheme 이 달라
  /// 위젯 bundle id 로 고른다(앱 config 의 expo.scheme 과 같아야 한다).
  static func url(pstore: String) -> URL? {
    let bundleId = Bundle.main.bundleIdentifier ?? ""
    let scheme: String
    if bundleId.hasPrefix("com.kaldoo.lchayim") {
      scheme = "lchayim"
    } else if bundleId.hasPrefix("com.kaldoo.andingspace") {
      scheme = "andingspace"
    } else {
      scheme = "gosca"
    }
    var c = URLComponents()
    c.scheme = scheme
    c.host = "live"
    c.queryItems = [URLQueryItem(name: "pstore", value: pstore)]
    return c.url
  }
}
