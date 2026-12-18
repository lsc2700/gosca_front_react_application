/**
 * 이용 현황 라이브 액티비티 위젯 확장 (@bacons/apple-targets).
 * bundle id 는 앱 변형별로 `<앱 bundle id>.LiveActivity`:
 *   com.gosca.users.LiveActivity / com.kaldoo.lchayim.LiveActivity / com.kaldoo.andingspace.LiveActivity
 * 서명(프로비저닝 프로필)은 docs/라이브액티비티_EAS_빌드_준비.md 참고.
 * @type {import('@bacons/apple-targets/app.plugin').ConfigFunction}
 */
module.exports = () => ({
  type: "widget",
  name: "LiveActivity",
  displayName: "이용 현황",
  bundleIdentifier: ".LiveActivity",
  deploymentTarget: "16.2",
  frameworks: ["SwiftUI", "WidgetKit", "ActivityKit"],
});
