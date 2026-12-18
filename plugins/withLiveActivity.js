const { withInfoPlist } = require("expo/config-plugins");

/**
 * 이용 현황 라이브 액티비티(아이폰).
 * - 메인 앱 Info.plist 에 NSSupportsLiveActivities 를 켠다(세 앱 변형 모두).
 * - 위젯 확장은 @bacons/apple-targets 가 targets/live-activity 를 읽어 만든다.
 */
function withLiveActivity(config) {
  config = withInfoPlist(config, (next) => {
    next.modResults.NSSupportsLiveActivities = true;
    return next;
  });
  return config;
}

module.exports = withLiveActivity;
