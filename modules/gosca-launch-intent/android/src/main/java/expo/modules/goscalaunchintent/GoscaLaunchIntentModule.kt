package expo.modules.goscalaunchintent

import android.content.Intent
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * 최근 앱 목록에서 다시 연 실행인지 알려 준다.
 * 안드로이드는 이때 처음 연 인텐트(스티커·링크 주소)를 그대로 다시 주므로, 그 주소로 입실을 또 하지 않게 한다(2026-12-19).
 */
class GoscaLaunchIntentModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("GoscaLaunchIntent")

    Function("launchedFromHistory") {
      val flags = appContext.currentActivity?.intent?.flags ?: 0
      (flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0
    }
  }
}
