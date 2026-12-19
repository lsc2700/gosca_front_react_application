package expo.modules.goscalaunchintent

import android.content.Intent
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * 처음 실행 인텐트가 예전 것인지 알려 준다(2026-12-19).
 * - 최근 앱 목록에서 다시 연 실행(FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
 * - 시스템이 프로세스만 정리한 뒤 저장된 상태로 되살린 실행(GoscaLaunchState.restored)
 * 이때 안드로이드는 처음 연 인텐트(알림 누름·스티커·링크)를 그대로 다시 주므로 같은 이동·입실을 또 하지 않게 한다.
 */
class GoscaLaunchIntentModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("GoscaLaunchIntent")

    Function("launchedFromHistory") {
      val flags = appContext.currentActivity?.intent?.flags ?: 0
      (flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0 || GoscaLaunchState.restored
    }
  }
}
