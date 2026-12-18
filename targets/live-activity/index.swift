import SwiftUI
import WidgetKit

/// 위젯 확장 진입점. 홈 화면 위젯은 없고 이용 현황 라이브 액티비티만 둔다.
@main
struct GoscaLiveActivityBundle: WidgetBundle {
  var body: some Widget {
    GoscaUseLiveActivity()
  }
}
