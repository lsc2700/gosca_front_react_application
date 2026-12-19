const { withMainActivity } = require("expo/config-plugins");

const MARK = "GoscaLaunchState.restored = savedInstanceState != null";

/**
 * MainActivity.onCreate 첫머리에 「저장된 상태로 되살아났는지」를 남긴다(gosca-launch-intent 가 읽음).
 * 템플릿이 super.onCreate(null) 로 상태를 버리므로 그 전에 기록해야 한다(2026-12-19).
 */
function withLaunchRestoreFlag(config) {
  return withMainActivity(config, (next) => {
    const main = next.modResults;
    if (main.language !== "kt") {
      throw new Error("withLaunchRestoreFlag: MainActivity 가 Kotlin 이 아닙니다.");
    }
    if (main.contents.includes(MARK)) return next;
    const anchor = /override fun onCreate\(savedInstanceState: Bundle\?\) \{\n/;
    if (!anchor.test(main.contents)) {
      throw new Error("withLaunchRestoreFlag: MainActivity.onCreate 를 찾지 못했습니다.");
    }
    main.contents = main.contents.replace(
      anchor,
      (m) =>
        `${m}    // 시스템이 프로세스만 정리한 뒤 되살린 실행이면 예전 알림·링크 인텐트를 다시 처리하지 않는다(gosca-launch-intent).\n` +
        `    expo.modules.goscalaunchintent.${MARK}\n`,
    );
    return next;
  });
}

module.exports = withLaunchRestoreFlag;
module.exports.MARK = MARK;
