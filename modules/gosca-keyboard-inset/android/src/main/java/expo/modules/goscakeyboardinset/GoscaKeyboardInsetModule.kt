package expo.modules.goscakeyboardinset

import android.view.View
import android.view.ViewTreeObserver
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * 키보드 높이(dp)를 알린다. 앱은 edge-to-edge 라 adjustResize 가 창을 줄이지 않고,
 * RN Keyboard 이벤트는 보이기·숨기기가 바뀔 때만 와서 열린 채 높이가 바뀌면 따라가지 못한다.
 * 화면 배치가 바뀔 때마다 IME 인셋에서 시스템 바를 뺀 값을 읽어, 바뀌었을 때만 보낸다.
 */
class GoscaKeyboardInsetModule : Module() {
  private var rootView: View? = null
  private var layoutListener: ViewTreeObserver.OnGlobalLayoutListener? = null
  private var lastHeight = -1

  override fun definition() = ModuleDefinition {
    Name("GoscaKeyboardInset")
    Events("onKeyboardInset")

    OnStartObserving { start() }
    OnStopObserving { stop() }
    OnDestroy { stop() }
  }

  private fun start() {
    val activity = appContext.currentActivity ?: return
    activity.runOnUiThread {
      if (layoutListener != null) return@runOnUiThread
      val view = activity.window.decorView
      val listener = ViewTreeObserver.OnGlobalLayoutListener { report(view) }
      view.viewTreeObserver.addOnGlobalLayoutListener(listener)
      rootView = view
      layoutListener = listener
      lastHeight = -1
      report(view)
    }
  }

  private fun stop() {
    val view = rootView ?: return
    val listener = layoutListener ?: return
    view.post {
      if (view.viewTreeObserver.isAlive) view.viewTreeObserver.removeOnGlobalLayoutListener(listener)
    }
    rootView = null
    layoutListener = null
  }

  private fun report(view: View) {
    val insets = ViewCompat.getRootWindowInsets(view) ?: return
    val visible = insets.isVisible(WindowInsetsCompat.Type.ime())
    val ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
    val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars()).bottom
    val px = if (visible) max(0, ime - bars) else 0
    val height = (px / view.resources.displayMetrics.density).roundToInt()
    if (height == lastHeight) return
    lastHeight = height
    sendEvent("onKeyboardInset", mapOf("height" to height))
  }
}
