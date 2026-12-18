package expo.modules.goscakeyboardinset

import android.os.Handler
import android.os.Looper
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
  // 아래 상태는 모두 메인 스레드에서만 읽고 바꾼다(main.post 로 순서대로 처리 → start/stop 경쟁 없음).
  private val main = Handler(Looper.getMainLooper())
  private var observing = false
  private var rootView: View? = null
  private var layoutListener: ViewTreeObserver.OnGlobalLayoutListener? = null
  private var lastHeight = -1

  override fun definition() = ModuleDefinition {
    Name("GoscaKeyboardInset")
    Events("onKeyboardInset")

    OnStartObserving { main.post { observing = true; attach() } }
    OnStopObserving { main.post { observing = false; detach() } }
    OnDestroy { main.post { observing = false; detach() } }
    // 구독할 때 activity 가 아직 없었거나(알림으로 열 때) activity 가 새로 만들어졌으면 여기서 다시 붙는다.
    OnActivityEntersForeground { main.post { attach() } }
  }

  private fun attach() {
    if (!observing) return
    val view = appContext.currentActivity?.window?.decorView ?: return
    if (rootView === view && layoutListener != null) {
      // 같은 화면으로 돌아와도 그사이 키보드가 닫혔을 수 있다 → 배치가 안 일어나도 지금 값을 한 번 읽는다.
      report(view)
      return
    }
    detach()
    val listener = ViewTreeObserver.OnGlobalLayoutListener { report(view) }
    view.viewTreeObserver.addOnGlobalLayoutListener(listener)
    rootView = view
    layoutListener = listener
    lastHeight = -1
    report(view)
  }

  private fun detach() {
    val view = rootView
    val listener = layoutListener
    rootView = null
    layoutListener = null
    if (view != null && listener != null && view.viewTreeObserver.isAlive) {
      view.viewTreeObserver.removeOnGlobalLayoutListener(listener)
    }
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
