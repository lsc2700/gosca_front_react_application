package expo.modules.goscalaunchintent

import android.content.Intent
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.install.model.UpdateAvailability
import expo.modules.kotlin.Promise
import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.os.Build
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

    // Play의 현재 사용자·기기 배포 대상만 사용한다. 업데이트 화면은 실행하지 않는다.
    AsyncFunction("availablePlayBuild") { promise: Promise ->
      val context = appContext.reactContext
      if (context == null || context.packageName != "com.user.gosca") {
        promise.resolve(null)
      } else {
        AppUpdateManagerFactory.create(context).appUpdateInfo.addOnCompleteListener { task ->
          val info = if (task.isSuccessful) task.result else null
          val version = if (info != null && info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE)
            info.availableVersionCode() else null
          promise.resolve(version)
        }
      }
    }

    // 지난 실행의 종료 분류만 반환한다. 설명, 메모리 덤프, 스택, 패키지명은 내보내지 않는다.
    AsyncFunction("previousExit") {
      val ctx = appContext.reactContext
      if (ctx == null || Build.VERSION.SDK_INT < 30) return@AsyncFunction null
      val prefs = ctx.getSharedPreferences("gosca.screen.test", 0)
      val since = prefs.getLong("checked", 0L)
      val now = System.currentTimeMillis()
      prefs.edit().putLong("checked", now).apply()
      if (since == 0L) return@AsyncFunction null
      val am = ctx.getSystemService(ActivityManager::class.java)
      val record = am.getHistoricalProcessExitReasons(ctx.packageName, 0, 8)
        .firstOrNull { it.processName == ctx.packageName } ?: return@AsyncFunction null
      if (record.timestamp <= since || record.timestamp > now || now - record.timestamp > 86400000L) {
        return@AsyncFunction null
      }
      when (record.reason) {
        ApplicationExitInfo.REASON_CRASH -> "crash"
        ApplicationExitInfo.REASON_CRASH_NATIVE -> "native"
        ApplicationExitInfo.REASON_ANR -> "anr"
        ApplicationExitInfo.REASON_LOW_MEMORY -> "memory"
        ApplicationExitInfo.REASON_PACKAGE_UPDATED -> "updated"
        else -> null
      }
    }

    Function("launchedFromHistory") {
      val flags = appContext.currentActivity?.intent?.flags ?: 0
      (flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0 || GoscaLaunchState.restored
    }
  }
}
