package expo.modules.goscalaunchintent

/**
 * MainActivity.onCreate 가 저장된 상태(savedInstanceState)로 되살아났는지.
 * 시스템이 백그라운드에서 프로세스만 정리한 뒤 다시 열면 예전 실행 인텐트(알림 누름·링크)가 그대로 다시 오고,
 * 새로 누른 알림·링크는 onNewIntent 로 따로 온다. 그래서 되살린 실행이면 처음 인텐트를 처리하지 않는다(2026-12-19).
 * plugins/withLaunchRestoreFlag.js 가 MainActivity 에 값을 넣는 줄을 끼운다.
 */
object GoscaLaunchState {
  @JvmStatic
  @Volatile
  var restored: Boolean = false
}
