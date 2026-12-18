import ActivityKit
import Foundation

/// 이용 현황 라이브 액티비티 값 (기획 약속 8-3).
/// 위젯 확장(targets/live-activity)과 앱 모듈(modules/gosca-live-activity)에 **똑같은 내용**으로 둔다.
/// 서버 push-to-start 의 attributes-type 이 이 타입 이름("GoscaUseAttributes")이다.
/// 시각은 epoch 초. 화면에서는 Date(timeIntervalSince1970:) 로 바꾼다.
@available(iOS 16.1, *)
struct GoscaUseAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var state: String
    var storeName: String
    var seat: String
    var passName: String
    var startAt: Double
    var endAt: Double?
    var todayStartAt: Double?
    var updatedAt: Double

    enum CodingKeys: String, CodingKey {
      case state, storeName, seat, passName, startAt, endAt, todayStartAt, updatedAt
    }

    init(
      state: String,
      storeName: String,
      seat: String,
      passName: String,
      startAt: Double,
      endAt: Double?,
      todayStartAt: Double?,
      updatedAt: Double
    ) {
      self.state = state
      self.storeName = storeName
      self.seat = seat
      self.passName = passName
      self.startAt = startAt
      self.endAt = endAt
      self.todayStartAt = todayStartAt
      self.updatedAt = updatedAt
    }

    /// 서버가 빈 글자 칸을 빼고 보내도 카드가 뜨게 기본값을 둔다.
    init(from decoder: Decoder) throws {
      let c = try decoder.container(keyedBy: CodingKeys.self)
      state = try c.decodeIfPresent(String.self, forKey: .state) ?? "IN_USE"
      storeName = try c.decodeIfPresent(String.self, forKey: .storeName) ?? ""
      seat = try c.decodeIfPresent(String.self, forKey: .seat) ?? ""
      passName = try c.decodeIfPresent(String.self, forKey: .passName) ?? ""
      let now = Date().timeIntervalSince1970
      startAt = try c.decodeIfPresent(Double.self, forKey: .startAt) ?? now
      endAt = try c.decodeIfPresent(Double.self, forKey: .endAt)
      todayStartAt = try c.decodeIfPresent(Double.self, forKey: .todayStartAt)
      updatedAt = try c.decodeIfPresent(Double.self, forKey: .updatedAt) ?? now
    }
  }

  var pstore: String
}
