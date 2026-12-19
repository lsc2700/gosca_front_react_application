package expo.modules.goscanfcandroid

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.nfc.NdefMessage
import android.nfc.NdefRecord
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.nfc.tech.Ndef
import android.nfc.tech.NdefFormatable
import android.nfc.tech.NfcA
import android.nfc.tech.NfcB
import android.nfc.tech.NfcF
import android.nfc.tech.NfcV
import android.nfc.tech.TagTechnology
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import java.lang.ref.WeakReference
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import expo.modules.goscalaunchintent.GoscaLaunchState
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * 웹뷰가 못 읽는 NFC 스티커를 앱이 읽어 웹에 넘긴다(2026-12-19, git 밖 android/ 의 GoscaNfcModule·MainActivity 를 옮김).
 *
 * - 읽기는 관리자가 그 지점 NFC 를 켠 경우에만 붙는다: 회원 웹이 nfcEnabled 지점에서만 ensureEnabled·prepareScan 을 부르고,
 *   꺼진 지점에서는 release 를 부른다. 앱을 켠 것만으로는 읽기를 붙이지 않는다.
 * - ensureEnabled 는 설정 창을 띄우지 않는다. 문열기 버튼(prepareScan)일 때만 「스티커에 대 주세요」·「NFC가 꺼져 있습니다」.
 * - 읽기 모드는 주소(/nfc/)가 든 스티커만 받는다. 태그를 붙잡고 있으면 삼성 폰이 탐색을 꺼 버려 버튼마다 다시 붙인다.
 * - 앱이 꺼져 있을 때 댄 스티커는 시스템이 NDEF_DISCOVERED 인텐트로 넘긴다(매니페스트 필터는 plugins/withAndroidNfc.js).
 *
 * 아래 상태는 모두 메인 스레드에서만 읽고 바꾼다(main.post).
 */
class GoscaNfcAndroidModule : Module() {
  private val main = Handler(Looper.getMainLooper())

  /**
   * 관리자에서 이 지점 NFC 를 켠 뒤(웹의 ensure)에만 true. 이때만 화면 복귀마다 읽기를 다시 붙인다.
   * 문열기 버튼·스티커 기록은 그 한 번만 읽기를 붙이고, 끝나면(읽음·기록·취소) 이 값이 false 면 읽기를 다시 뗀다.
   */
  private var nfcWanted = false
  /** 버튼으로 켰는데 NFC 가 꺼져 설정에 다녀온 경우, 돌아오면 읽기를 이어 간다. */
  private var awaitNfcEnable = false
  /** awaitNfcEnable 이 스티커 기록(prepareWrite)을 위한 것인지. 돌아왔을 때 기록 요청이 없어졌으면 읽기로 바꾸지 않는다. */
  private var awaitForWrite = false
  /**
   * 다음에 닿는 스티커에 기록할 주소와 요청 시각(prepareWrite). 읽기 모드 콜백(NFC 스레드)이 꺼내 쓰므로 원자 참조로 둔다.
   * 「스티커에 대 주세요」를 취소하거나 WRITE_MAX_MS 가 지나면 버린다 → 나중에 댄 입실 스티커를 덮어쓰지 않게.
   */
  private data class WriteRequest(val url: String, val at: Long)
  private val pendingWrite = AtomicReference<WriteRequest?>(null)

  private sealed class WriteTake {
    /** 기록 요청 없음 → 읽기 */
    object None : WriteTake()
    /** 기록 요청이 있었지만 시한이 지남 → 읽지도 기록하지도 않고 write-unsupported */
    object Expired : WriteTake()
    data class Go(val url: String) : WriteTake()
  }

  /** 기록 요청이 있고 아직 시한(WRITE_MAX_MS) 안인지 */
  private fun writeStillWanted(): Boolean {
    val request = pendingWrite.get() ?: return false
    return SystemClock.elapsedRealtime() - request.at <= WRITE_MAX_MS
  }

  /**
   * 기다리는 기록 주소를 꺼낸다(한 번만). 요청한 지 WRITE_MAX_MS 가 지났으면 Expired — 그 스티커를 입실로 읽지 않는다
   * (기록하려고 댄 관리자가 입실 스티커를 대 입실되지 않게).
   */
  private fun takeWrite(): WriteTake {
    val request = pendingWrite.getAndSet(null) ?: return WriteTake.None
    if (SystemClock.elapsedRealtime() - request.at > WRITE_MAX_MS || request.url.isBlank()) {
      return WriteTake.Expired
    }
    return WriteTake.Go(request.url)
  }
  private var nfcPrompt: AlertDialog? = null
  private var tapPrompt: AlertDialog? = null

  /**
   * JS 가 아직 구독하지 않았을 때 들어온 스티커 주소(앱이 막 켜졌을 때)와 읽은 시각. 구독되면 보낸다.
   * 읽은 지 QUEUE_MAX_MS 가 지났으면 버린다(JS 를 다시 불러오는 동안 대고 자리를 뜬 스티커가 한참 뒤 새로 읽은 것처럼
   * 넘어가 늦은 입실·문 열림이 일어나지 않게 — 앱은 받은 시각부터 들고 있는 시간을 센다).
   */
  private var observing = false
  private var queuedUrl: String? = null
  private var queuedAt = 0L

  /**
   * 되읽기 거르기. 읽기 모드는 스티커가 닿아 있는 동안 다시 읽지 않고, 다시 붙일 때만 그 자리의 스티커를 곧바로 다시 읽는다.
   * 그래서 버튼이 아닌 이유(웹의 읽기 켜기·화면 복귀)로 다시 붙인 직후 ARM_ECHO_MS 안에, 마지막으로 처리한 스티커
   * (링크로 앱을 연 스티커 포함)와 같은 주소를 읽으면 폰이 그대로 놓여 있던 것으로 보고 거른다(입실 직후 퇴실로 뒤집힘 방지).
   * 문열기 버튼으로 붙인 읽기는 사용자가 지금 읽으려는 것이라 거르지 않는다.
   * 기록한 지 ECHO_MAX_MS 가 지난 스티커는 되읽기로 보지 않는다(몇 시간 뒤 같은 스티커를 일부러 댄 것은 보낸다).
   * 다만 다시 붙인 뒤 RESTING_TAG_MS 안에 곧바로 읽힌 스티커는 주소·기록과 상관없이 거른다: 붙이는 순간 이미 닿아 있던
   * 스티커다(스티커 위에 폰을 1분 넘게 둔 채 화면을 다시 켬, 프로세스가 다시 떠 마지막 처리 기록이 없음). 일부러 대는 손은
   * 화면이 켜진 뒤 이보다 늦다.
   * 같은 스티커를 잇달아 댄 것(손 떨림 등)의 반복 거르기는 앱(App.tsx recentNfcLinkRef, 10초) 한 곳에서만 한다.
   */
  private var echoUrl: String? = null
  private var echoAt = 0L
  private var armedByButton = false
  /**
   * 읽기 모드를 붙여 둔 화면. 이미 붙어 있으면 웹의 ensure(화면이 다시 보일 때마다·이용권 카드마다 옴)로 다시 붙이지 않는다
   * → 다시 붙일 때마다 「붙인 직후 0.7초」 거르기가 새로 시작돼 그 사이 정상 접촉이 버려지지 않게.
   */
  private var armedActivity: WeakReference<Activity>? = null
  /**
   * 지금 읽기 세션이 태그를 받았는지(넘긴 읽기·걸러진 되읽기·기록·주소 없는 태그 모두). 일부 기기(삼성 등)는 태그를 받은 뒤
   * 탐색을 멈추므로, 받은 뒤에는 ensure 가 와도 다시 붙인다(이미 붙어 있으면 다시 붙이지 않는 것은 아직 받지 않은 세션만).
   * 폰이 스티커 위에 놓여 있으면 ensure 마다 다시 붙어 그 스티커를 또 읽고 거르지만, 그동안은 다른 접촉이 없으므로 괜찮다.
   * ensure 는 화면이 다시 보일 때만 오므로 받은 태그가 떨어지면 모듈도 스스로 다시 붙인다(watchTagGone).
   */
  private var sessionTouched = false
  @Volatile private var sessionSeq = 0
  /** 읽기 모드 콜백이 태그를 받을 때마다 NFC 스레드에서 올린다. 앞 태그가 떨어져 다시 붙일 때 그 뒤 받은 태그가 있으면 붙이지 않는다. */
  private val touchSeq = AtomicLong(0)
  /** 받은 태그가 떨어졌는지 살피는 스레드(watchTagGone). 한 번에 한 태그만 — 새 태그를 받으면 앞 것은 그만 살핀다. */
  private val presenceExecutor = Executors.newSingleThreadExecutor()
  /** 지금 세션이 마지막으로 받은 스티커의 입실 주소(기록이면 기록한 주소, 주소를 모르면 null). 스스로 다시 붙일 때 거르기에 쓴다. */
  private var sessionLastUrl: String? = null

  /**
   * JS 가 이 모듈을 쓰기 시작했는지(읽기·기록·켜기·끄기 호출, 이벤트 구독). git 밖 옛 android/ 빌드에도 이 모듈이 자동
   * 연결되지만 JS 는 옛 모듈(NativeModules.GoscaNfc)만 쓴다 → 그 빌드에서는 생명주기에서 읽기 모드·인텐트를 건드리지 않는다
   * (옛 MainActivity 가 켠 읽기 모드를 뒤늦게 끄거나 인텐트를 지우지 않게).
   */
  @Volatile private var active = false
  private var foreground = false

  /** 앱이 앞에 있는 채로 빠른 설정에서 NFC 를 껐다 켜면 읽기 모드가 풀린다 → 켜지면 다시 붙인다. */
  private val adapterStateReceiver =
      object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
          main.post {
            // 방송 내용은 믿지 않고(다른 앱도 보낼 수 있음) 실제 NFC 상태를 본다. 꺼짐 → 켜짐으로 실제로 바뀐 때만
            // 다시 붙인다(켜진 채 흉내 낸 방송이 와도 다시 붙이지 않음 → 「붙인 직후 0.7초」 거르기가 새로 열리지 않게).
            val ctx = appContext.reactContext ?: return@post
            val enabled =
                try {
                  NfcAdapter.getDefaultAdapter(ctx)?.isEnabled == true
                } catch (_: Exception) {
                  false
                }
            val was = adapterWasEnabled
            adapterWasEnabled = enabled
            if (!active || !enabled || was == true || !foreground) return@post
            val activity = appContext.currentActivity ?: return@post
            armedActivity = null
            rearmOnForeground()
            // 지점이 NFC 를 켜지 않았어도 버튼 읽기·기록 중(「스티커에 대 주세요」)이면 그 세션을 다시 붙인다.
            if (armedByButton && armedActivity == null) {
              val adapter = NfcAdapter.getDefaultAdapter(activity) ?: return@post
              if (adapter.isEnabled) restartReader(activity, adapter, byButton = true)
            }
          }
        }
      }
  private var receiverRegistered = false
  /** 마지막으로 본 NFC 켜짐 상태. 꺼짐 → 켜짐으로 실제로 바뀐 때만 다시 붙인다(같은 상태의 방송·흉내 낸 방송은 무시). */
  private var adapterWasEnabled: Boolean? = null

  override fun definition() = ModuleDefinition {
    Name("GoscaNfcAndroid")
    Events(EVENT)

    OnCreate {
      val context = appContext.reactContext ?: return@OnCreate
      adapterWasEnabled =
          try {
            NfcAdapter.getDefaultAdapter(context)?.isEnabled
          } catch (_: Exception) {
            null
          }
      val filter = IntentFilter(NfcAdapter.ACTION_ADAPTER_STATE_CHANGED)
      try {
        if (Build.VERSION.SDK_INT >= 33) {
          context.registerReceiver(adapterStateReceiver, filter, Context.RECEIVER_EXPORTED)
        } else {
          context.registerReceiver(adapterStateReceiver, filter)
        }
        receiverRegistered = true
      } catch (_: Exception) {
      }
    }

    OnStartObserving {
      main.post {
        active = true
        observing = true
        val queued = queuedUrl
        queuedUrl = null
        if (queued != null && SystemClock.elapsedRealtime() - queuedAt <= QUEUE_MAX_MS) {
          publishUrl(queued)
        }
      }
    }
    OnStopObserving { main.post { observing = false } }

    Function("prepareScan") {
      main.post {
        active = true
        pendingWrite.set(null)
        armNfcReader(askIfOff = true)
      }
    }

    /** 관리자가 이 지점 NFC 를 켠 경우에만 웹이 부른다. */
    Function("ensureEnabled") {
      main.post {
        active = true
        nfcWanted = true
        armNfcReader(askIfOff = false)
      }
    }

    /** 관리자가 NFC 를 끈 지점에서는 읽기를 내린다. */
    Function("release") {
      main.post {
        active = true
        releaseNfcReader()
      }
    }

    /** 다음에 대는 스티커에 주소를 기록한다. 읽기 모드를 붙이고 「스티커에 대 주세요」 창을 띄운다(결과는 written·write-unsupported). */
    Function("prepareWrite") { url: String ->
      main.post {
        active = true
        pendingWrite.set(WriteRequest(url, SystemClock.elapsedRealtime()))
        armNfcReader(askIfOff = true, forWrite = true)
      }
    }

    /** 부팅 뒤 흐른 시간(ms, 잠든 시간 포함). 기기 시계를 바꿔도 흔들리지 않아 앱의 스티커 거르기·들고 있기 시계로 쓴다. */
    Function("bootClockMs") { SystemClock.elapsedRealtime().toDouble() }

    // onResume: 앱을 연 인텐트를 먼저 보고(스티커 기록), 켜 둔 지점이면 읽기를 다시 붙인다.
    OnActivityEntersForeground {
      main.post {
        foreground = true
        val activity = appContext.currentActivity ?: return@post
        if (!active) {
          // 아직 JS 가 쓰지 않음(막 켜짐·옛 빌드) → 처리하지 않되 「봤음」만 표시한다. 안 그러면 나중에 처음 앞으로 올 때
          // 그 옛 실행 인텐트를 지금 것처럼 처리해 「마지막 처리 스티커」를 지금 시각으로 적고, 바로 댄 같은 스티커를 거른다.
          markNfcIntentSeen(activity.intent, initial = true)
          return@post
        }
        deliverNfcIntent(activity, activity.intent, initial = true)
        rearmOnForeground()
      }
    }

    // onPause: 뒤에 있는 동안 읽기를 뗀다.
    OnActivityEntersBackground {
      main.post {
        foreground = false
        if (!active) return@post
        // 뒤로 가면 버튼으로 기다리던 읽기·기록은 끝낸다. 단, NFC 를 켜러 설정에 다녀오는 중(awaitNfcEnable)이면 이어 간다.
        // 기록 대기도 지운다: 웹은 취소로 보는데 남겨 두면, 돌아와 댄 입실 스티커를 덮어쓴다.
        if (!awaitNfcEnable) endButtonSession()
        armedActivity = null
        val activity = appContext.currentActivity ?: return@post
        val adapter = NfcAdapter.getDefaultAdapter(activity) ?: return@post
        try {
          adapter.disableReaderMode(activity)
        } catch (_: Exception) {
        }
      }
    }

    OnNewIntent { intent ->
      main.post {
        if (!active) {
          markNfcIntentSeen(intent, initial = false)
          return@post
        }
        val activity = appContext.currentActivity ?: return@post
        deliverNfcIntent(activity, intent, initial = false)
      }
    }

    // 액티비티가 다시 만들어지면(글꼴·언어 변경, 활동 유지 안 함) 그 창은 망가진다 → 닫고 비운다.
    OnActivityDestroys {
      main.post {
        if (!active) return@post
        // 창과 함께 버튼 읽기·기록 대기도 끝내고 웹에 알린다(「스티커에 대 주세요」 없이 다음 스티커를 덮어쓰지 않게).
        endButtonSession()
        armedActivity = null
        // NFC 를 켜러 설정에 간 버튼 읽기·기록도 끝내고 웹에 알린다(돌아와서 기록이 입실 읽기로 바뀌지 않게).
        if (awaitNfcEnable) cancelAwaitedButton()
        dismissPrompts()
      }
    }

    OnDestroy {
      main.post { dismissPrompts() }
      presenceExecutor.shutdownNow()
      if (receiverRegistered) {
        try {
          appContext.reactContext?.unregisterReceiver(adapterStateReceiver)
        } catch (_: Exception) {
        }
        receiverRegistered = false
      }
    }
  }

  /**
   * 앞에 나왔거나 NFC 가 다시 켜졌다 → 켜 둔 지점이면 읽기를 다시 붙인다. NFC 를 켜러 설정에 다녀온 버튼 읽기·기록
   * (awaitNfcEnable)도 이어 간다. 기록하러 갔는데 그 사이 기록 요청이 없어졌으면(화면이 다시 만들어짐·시한 지남)
   * 읽기로 바꾸지 않고 끝낸다.
   */
  private fun rearmOnForeground() {
    if (awaitNfcEnable && awaitForWrite && !writeStillWanted()) {
      cancelAwaitedButton()
    }
    if (nfcWanted || awaitNfcEnable) {
      armNfcReader(askIfOff = awaitNfcEnable, forWrite = awaitNfcEnable && awaitForWrite)
    }
  }

  private fun armNfcReader(askIfOff: Boolean, forWrite: Boolean = false) {
    val activity = appContext.currentActivity ?: return
    val adapter = NfcAdapter.getDefaultAdapter(activity)
    val hasNfc =
        adapter != null && activity.packageManager.hasSystemFeature(PackageManager.FEATURE_NFC)
    if (!hasNfc || adapter == null) {
      if (forWrite) pendingWrite.set(null)
      if (askIfOff) {
        // 웹은 scan-unsupported 를 「앱이 안내를 이미 띄움」으로 보고 조용히 끝낸다 → 여기서 안내한다(아이폰 모듈과 같게).
        showNoNfcDialog(activity, forWrite)
        emit(if (forWrite) "write-unsupported" else "scan-unsupported", null)
      }
      return
    }
    if (!adapter.isEnabled) {
      if (askIfOff) {
        awaitNfcEnable = true
        awaitForWrite = forWrite
        showEnableNfcDialog(activity)
      }
      return
    }
    awaitNfcEnable = false
    awaitForWrite = false
    // NFC 가 켜졌다 → 「NFC가 꺼져 있습니다」 창이 남아 있으면 닫는다(빠른 설정으로 켠 경우).
    try {
      nfcPrompt?.dismiss()
    } catch (_: Exception) {
    }
    nfcPrompt = null
    // 버튼이 아닌데(ensure·화면 복귀) 이 화면에 이미 붙어 있으면 그대로 둔다.
    if (!askIfOff && !sessionTouched && armedActivity?.get() === activity) return
    if (askIfOff) showTapDialog(activity)
    restartReader(activity, adapter, byButton = askIfOff)
  }

  /** 버튼마다 읽기를 다시 붙여, 꺼져 있던 탐색도 그 누름에서 다시 시작한다. */
  /**
   * afterTag: 태그를 받은 세션을 스스로 다시 붙이는 것(rearmAfterTag). lastTagUrl: 그 세션이 받은 스티커 주소(모르면 null)
   * → 그 자리에 남아 있는 그 스티커만 거르고 다른 스티커는 넘긴다.
   */
  private fun restartReader(
      activity: Activity,
      adapter: NfcAdapter,
      byButton: Boolean,
      afterTag: Boolean = false,
      lastTagUrl: String? = null,
  ) {
    try {
      adapter.disableReaderMode(activity)
      val flags =
          NfcAdapter.FLAG_READER_NFC_A or
              NfcAdapter.FLAG_READER_NFC_B or
              NfcAdapter.FLAG_READER_NFC_F or
              NfcAdapter.FLAG_READER_NFC_V
      val options = Bundle()
      options.putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 300)
      // 이 읽기 세션을 붙인 시각. 되읽기 판정은 이 값과 실제로 읽은 시각으로 한다
      // (메인 스레드 처리 시각·나중에 다시 붙인 시각으로 재면 정상 접촉이 버려지거나 닿아 있던 스티커가 통과함).
      val sessionArmedAt = SystemClock.elapsedRealtime()
      sessionSeq += 1
      val session = sessionSeq
      sessionTouched = false
      sessionLastUrl = null
      // 이 세션이 버튼 읽기인지(버튼으로 붙였거나, 버튼으로 기다리던 읽기가 이어지는 중). 되읽기 거르기는 이 값으로 한다.
      val sessionButton = byButton || armedByButton
      adapter.enableReaderMode(
          activity,
          { tag ->
            val readAt = SystemClock.elapsedRealtime()
            val touch = touchSeq.incrementAndGet()
            // NFC 스레드. 읽기·기록만 여기서 하고 나머지는 메인 스레드로.
            // 기록을 기다리는 중이면 이 스티커에 기록한다(빈 스티커도 됨 — 읽기보다 먼저 본다).
            val write = takeWrite()
            if (write != WriteTake.None) {
              val target = (write as? WriteTake.Go)?.url
              val ok = target != null && writeUrl(tag, target)
              main.post {
                // 기록도 태그를 받은 것 → 탐색을 멈추는 기기를 위해 다시 붙인다(기록한 주소면 그 스티커는 되읽기로 거름).
                markTouched(session, if (ok) target else null)
                armedByButton = false
                dismissTapPrompt()
                // 기록한 스티커가 대고 있는 채로 읽기 모드가 다시 붙어도 입실로 넘기지 않게(isRearmEcho).
                if (ok && target != null) rememberHandled(target)
                emit(if (ok) "written" else "write-unsupported", null)
                disarmIfUnwanted()
              }
              watchTagGone(tag, session, touch)
              return@enableReaderMode
            }
            val text = readText(tag)
            // 태그를 받았다(탐색을 멈추는 기기) → 떨어지면 다시 붙인다(입실 주소가 아닌 태그도).
            val touchedUrl = text?.takeIf { it.contains("/nfc/") }
            main.post { markTouched(session, touchedUrl) }
            watchTagGone(tag, session, touch)
            if (text == null || !text.contains("/nfc/")) return@enableReaderMode
            main.post {
              // 그 사이 다시 붙였거나(새 세션) 떼었으면(뒤로 감·release) 옛 세션의 읽기는 버린다.
              if (sessionSeq != session || armedActivity == null) return@post
              if (isRearmEcho(text, readAt, sessionArmedAt, sessionButton, afterTag, lastTagUrl)) return@post
              // 버튼으로 기다리던 읽기는 이 스티커로 끝난다.
              armedByButton = false
              dismissTapPrompt()
              publishUrl(text)
              disarmIfUnwanted()
            }
          },
          flags,
          options,
      )
      // 버튼으로 시작한 읽기는 스티커를 읽을 때까지 유지한다(그 사이 웹의 읽기 켜기·화면 복귀로 다시 붙어도).
      if (byButton) armedByButton = true
      armedActivity = WeakReference(activity)
    } catch (_: Exception) {
      armedActivity = null
      // 버튼 읽기·기록이면(이번에 버튼으로 붙였거나, 버튼으로 기다리던 세션을 다른 이유로 다시 붙이던 중)
      // 「스티커에 대 주세요」가 떠 있는데 읽기가 없다 → 끝내고 웹이 기다리지 않게 알린다.
      if (byButton || armedByButton) {
        val wasWrite = pendingWrite.getAndSet(null) != null
        armedByButton = false
        dismissTapPrompt()
        emit(if (wasWrite) "write-unsupported" else "scan-dismissed", null)
      }
      // 화면이 막 내려가는 중 등. 다음 onResume·버튼에서 다시 붙는다.
    }
  }

  /** 이 세션이 태그를 받았다(메인 스레드). 받은 스티커 주소는 다시 붙인 세션의 거르기에 쓴다. */
  private fun markTouched(session: Int, url: String?) {
    if (sessionSeq != session) return
    sessionTouched = true
    sessionLastUrl = url?.trim()
  }

  /**
   * 받은 태그가 폰에서 떨어지면 다시 붙인다(NFC 스레드에서 부름). 일부 기기(삼성 등)는 태그를 받은 뒤 탐색을 멈추고,
   * 웹의 ensure 는 화면이 다시 보일 때만 온다 → 앱을 앞에 둔 채 다음 스티커(퇴실 등)를 읽을 수 있게.
   * 떨어진 뒤에 붙이므로 폰을 스티커 위에 둔 채로는 다시 붙이지 않는다(붙일 때마다 그 스티커를 또 읽어 NFC 소리·진동이 반복됨).
   * 오래(PRESENCE_MAX_MS) 그대로 놓여 있으면 한 번 다시 붙인다(그 스티커는 되읽기로 걸러짐).
   */
  private fun watchTagGone(tag: Tag, session: Int, touch: Long) {
    try {
      presenceExecutor.execute {
        val tech = presenceTech(tag) ?: return@execute
        val startedAt = SystemClock.elapsedRealtime()
        while (touchSeq.get() == touch && sessionSeq == session &&
            SystemClock.elapsedRealtime() - startedAt < PRESENCE_MAX_MS) {
          if (!tagPresent(tech)) break
          try {
            Thread.sleep(PRESENCE_POLL_MS)
          } catch (_: InterruptedException) {
            return@execute
          }
        }
        if (touchSeq.get() != touch) return@execute
        main.post { rearmAfterTag(session, touch) }
      }
    } catch (_: Exception) {
      // 스레드가 닫힘(모듈 정리 중)
    }
  }

  private fun presenceTech(tag: Tag): TagTechnology? =
      NfcA.get(tag) ?: NfcB.get(tag) ?: NfcF.get(tag) ?: NfcV.get(tag)

  /** 태그가 아직 닿아 있는지(연결해 보고 바로 닫는다). 떨어졌거나 세션이 바뀌어 쓸 수 없으면 false. */
  private fun tagPresent(tech: TagTechnology): Boolean {
    return try {
      tech.connect()
      true
    } catch (_: Exception) {
      false
    } finally {
      try {
        tech.close()
      } catch (_: Exception) {
      }
    }
  }

  /**
   * 태그를 받은 세션을 다시 붙인다. 그 사이 다시 붙였거나(버튼·ensure·화면 복귀 → 새 세션) 다른 태그를 받았거나(그 태그가
   * 떨어질 때 붙임) 떼었거나(뒤로 감·release·지점이 NFC 를 켜지 않음) 버튼 읽기·기록·NFC 켜기 대기 중이면 하지 않는다.
   */
  private fun rearmAfterTag(session: Int, touch: Long) {
    if (sessionSeq != session || touchSeq.get() != touch) return
    if (!nfcWanted || !foreground || armedByButton || awaitNfcEnable) return
    if (pendingWrite.get() != null) return
    val activity = armedActivity?.get() ?: return
    if (activity !== appContext.currentActivity) return
    val adapter = NfcAdapter.getDefaultAdapter(activity) ?: return
    if (!adapter.isEnabled) return
    restartReader(activity, adapter, byButton = false, afterTag = true, lastTagUrl = sessionLastUrl)
  }

  /** 관리자에서 NFC 를 끈 지점. 읽기를 떼고 안내 창도 남기지 않는다. */
  private fun releaseNfcReader() {
    // 버튼 읽기·기록·NFC 켜기 대기 중이었으면 웹이 기다리지 않게 알린다(창은 dismiss 로 닫혀 취소 처리가 돌지 않음).
    if (armedByButton || awaitNfcEnable) {
      val wasWrite = awaitForWrite || pendingWrite.get() != null
      emit(if (wasWrite) "write-unsupported" else "scan-dismissed", null)
    }
    nfcWanted = false
    pendingWrite.set(null)
    awaitNfcEnable = false
    awaitForWrite = false
    armedByButton = false
    dismissPrompts()
    armedActivity = null
    val activity = appContext.currentActivity ?: return
    val adapter = NfcAdapter.getDefaultAdapter(activity) ?: return
    try {
      adapter.disableReaderMode(activity)
    } catch (_: Exception) {
    }
  }

  /** 사용자가 「스티커에 대 주세요」를 취소했다 → 버튼 읽기를 끝내고 웹이 기다리지 않게 알린다. */
  private fun endButtonScan() {
    tapPrompt = null
    endButtonSession()
  }

  /**
   * 버튼 읽기·기록을 알림과 함께 끝낸다(창 닫기·기록 대기 지우기·읽기 떼기). 기록 중이었으면 write-unsupported,
   * 읽기면 scan-dismissed → 웹이 기다리지 않는다. 버튼으로 기다리는 중이 아니면 기록 대기만 지운다.
   */
  private fun endButtonSession() {
    val wasWrite = pendingWrite.getAndSet(null) != null
    if (!armedByButton) return
    armedByButton = false
    dismissTapPrompt()
    emit(if (wasWrite) "write-unsupported" else "scan-dismissed", null)
    disarmIfUnwanted()
  }

  /** NFC 를 켜러 설정에 간 버튼 읽기·기록을 끝낸다. 웹이 기다리지 않게 기록이면 write-unsupported, 읽기면 scan-dismissed. */
  private fun cancelAwaitedButton() {
    val wasWrite = awaitForWrite
    awaitNfcEnable = false
    awaitForWrite = false
    pendingWrite.set(null)
    emit(if (wasWrite) "write-unsupported" else "scan-dismissed", null)
  }

  /** 버튼 읽기·기록이 끝났다. 이 지점이 NFC 를 켜지 않았으면(nfcWanted=false) 읽기를 뗀다. */
  private fun disarmIfUnwanted() {
    if (nfcWanted) return
    armedActivity = null
    val activity = appContext.currentActivity ?: return
    val adapter = NfcAdapter.getDefaultAdapter(activity) ?: return
    try {
      adapter.disableReaderMode(activity)
    } catch (_: Exception) {
    }
  }

  private fun dismissTapPrompt() {
    try {
      tapPrompt?.dismiss()
    } catch (_: Exception) {
      // 이미 떨어져 나간 창(View not attached to window manager)
    }
    tapPrompt = null
  }

  private fun dismissPrompts() {
    dismissTapPrompt()
    try {
      nfcPrompt?.dismiss()
    } catch (_: Exception) {
    }
    nfcPrompt = null
  }

  /** 안드로이드는 시스템 시트가 없어서, 버튼을 누른 사실만 화면에 보여 준다. */
  private fun showTapDialog(activity: Activity) {
    if (activity.isFinishing || tapPrompt?.isShowing == true) return
    tapPrompt =
        AlertDialog.Builder(activity)
            .setTitle("스티커에 대 주세요")
            .setMessage("휴대폰 뒷면 가운데를 스티커에 대 주세요.")
            .setNegativeButton("취소") { dialog, _ ->
              dialog.dismiss()
              endButtonScan()
            }
            .setOnCancelListener { endButtonScan() }
            .create()
    tapPrompt?.show()
  }

  /** NFC 칩이 없는 휴대폰. */
  private fun showNoNfcDialog(activity: Activity, forWrite: Boolean) {
    if (activity.isFinishing) return
    try {
      AlertDialog.Builder(activity)
          .setTitle("NFC")
          .setMessage(
              if (forWrite) "이 휴대폰은 NFC 를 지원하지 않아 스티커를 기록할 수 없습니다."
              else "이 휴대폰은 NFC 를 지원하지 않습니다. 화면의 QR 로 입실해 주세요.")
          .setPositiveButton("확인") { dialog, _ -> dialog.dismiss() }
          .show()
    } catch (_: Exception) {
    }
  }

  /** NFC 가 꺼져 있을 때. 설정은 실제로 열리는 화면만, 확인은 창만 닫는다. */
  private fun showEnableNfcDialog(activity: Activity) {
    if (activity.isFinishing || nfcPrompt?.isShowing == true) return
    nfcPrompt =
        AlertDialog.Builder(activity)
            .setTitle("NFC가 꺼져 있습니다")
            .setMessage("입실 스티커를 쓰려면 설정에서 NFC를 켜 주세요.")
            .setNegativeButton("확인") { dialog, _ ->
              dialog.dismiss()
              cancelAwaitedButton()
            }
            .setPositiveButton("설정") { dialog, _ ->
              dialog.dismiss()
              openNfcSettings(activity)
            }
            .setOnCancelListener {
              cancelAwaitedButton()
            }
            .create()
    nfcPrompt?.show()
  }

  private fun openNfcSettings(activity: Activity) {
    val candidates =
        listOf(
            Intent(Settings.Panel.ACTION_NFC),
            Intent(Settings.ACTION_NFC_SETTINGS),
            Intent(Settings.ACTION_WIRELESS_SETTINGS),
            Intent(Settings.ACTION_SETTINGS),
        )
    for (intent in candidates) {
      if (intent.resolveActivity(activity.packageManager) == null) continue
      try {
        activity.startActivity(intent)
        return
      } catch (_: ActivityNotFoundException) {
      }
    }
    // 열 수 있는 설정 화면이 없다 → 기다리지 않게 버튼 읽기·기록을 끝낸다.
    cancelAwaitedButton()
  }

  /**
   * 시스템이 넘긴 태그 인텐트(주소 없는 태그만). 한 번 넘긴 인텐트는 지워 onResume 마다 다시 보내지 않는다.
   *
   * 스티커 주소(/nfc/)가 든 인텐트는 여기서 건드리지 않는다: RN Linking 이 NDEF_DISCOVERED 주소를
   * getInitialURL·url 이벤트로 넘기고, App.tsx openNfcLink 가 처리한다(꺼진 앱이면 웹뷰를 /nfc/ 로 열기,
   * 최근 앱 목록에서 다시 연 경우 막기, 같은 스티커 10초 안 반복 거르기). 여기서도 보내면 두 번 처리되고,
   * 인텐트를 지우면 getInitialURL 이 주소를 못 받는다(2026-12-19 리뷰).
   */
  private fun deliverNfcIntent(activity: Activity, intent: Intent?, initial: Boolean) {
    if (intent == null) return
    val action = intent.action ?: return
    if (
        action != NfcAdapter.ACTION_NDEF_DISCOVERED &&
            action != NfcAdapter.ACTION_TECH_DISCOVERED &&
            action != NfcAdapter.ACTION_TAG_DISCOVERED
    ) {
      return
    }
    // 같은 인텐트를 onResume 마다 다시 보지 않게 인텐트에 표시한다(액티비티가 setIntent 를 하든 말든).
    // 다른 앱이 보낸 인텐트의 extra 가 풀리지 않으면(BadParcelableException 등) 그 인텐트는 무시한다.
    try {
      if (intent.getBooleanExtra(SEEN_EXTRA, false)) return
      intent.putExtra(SEEN_EXTRA, true)
    } catch (_: RuntimeException) {
      return
    }
    // 최근 앱 목록에서 다시 열거나, 프로세스가 정리된 뒤 저장 상태로 되살린 실행이면 예전 인텐트가 다시 온다
    // → 기록·읽기·쓰기 모두 하지 않는다(App.tsx launchedFromHistory 와 같은 판정).
    if ((intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return
    if (initial && GoscaLaunchState.restored) return
    val url = intent.dataString
    if (!url.isNullOrBlank() && url.contains("/nfc/")) {
      // 보내지는 않지만 「마지막으로 처리한 스티커」로 기록한다: 이어서 읽기 모드가 다시 붙으며 대고 있던
      // 같은 스티커를 곧바로 다시 읽으면 거른다(isRearmEcho).
      rememberHandled(url)
      return
    }
    val tag =
        try {
          if (Build.VERSION.SDK_INT >= 33) {
            intent.getParcelableExtra(NfcAdapter.EXTRA_TAG, Tag::class.java)
          } else {
            @Suppress("DEPRECATION") intent.getParcelableExtra(NfcAdapter.EXTRA_TAG)
          }
        } catch (_: RuntimeException) {
          null
        } ?: return
    clearIntent(activity, intent)
    handleTag(tag)
  }

  /**
   * NFC 인텐트에 「봤음」 표시만 한다(읽기·기록·웹 전달은 하지 않음). 스티커 주소(/nfc/)면 처음 볼 때 한 번
   * 「마지막 처리 스티커」로 적는다 → 스티커로 앱을 켠 뒤 웹이 읽기를 붙일 때 폰이 그 스티커 위에 그대로 있으면 거른다.
   * 이미 표시한 인텐트는 다시 적지 않는다(나중에 앞으로 올 때마다 옛 스티커를 지금 시각으로 적지 않게).
   * 최근 앱 목록·저장 상태로 되살린 실행은 예전 인텐트라 적지 않는다. extra 가 풀리지 않는 인텐트는 무시.
   */
  private fun markNfcIntentSeen(intent: Intent?, initial: Boolean) {
    val action = intent?.action ?: return
    if (
        action != NfcAdapter.ACTION_NDEF_DISCOVERED &&
            action != NfcAdapter.ACTION_TECH_DISCOVERED &&
            action != NfcAdapter.ACTION_TAG_DISCOVERED
    ) {
      return
    }
    try {
      if (intent.getBooleanExtra(SEEN_EXTRA, false)) return
      intent.putExtra(SEEN_EXTRA, true)
    } catch (_: RuntimeException) {
      return
    }
    if ((intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return
    if (initial && GoscaLaunchState.restored) return
    val url = intent.dataString
    if (!url.isNullOrBlank() && url.contains("/nfc/")) rememberHandled(url)
  }

  private fun clearIntent(activity: Activity, intent: Intent) {
    if (activity.intent === intent) activity.intent = Intent(activity, activity.javaClass)
  }

  private fun handleTag(tag: Tag) {
    val write = takeWrite()
    if (write != WriteTake.None) {
      val target = (write as? WriteTake.Go)?.url
      emit(if (target != null && writeUrl(tag, target)) "written" else "write-unsupported", null)
      return
    }
    val text = readText(tag) ?: return
    publishUrl(text)
  }

  /**
   * 버튼이 아닌 이유로 다시 붙인 직후, 마지막으로 처리한 스티커를 다시 읽은 것인지.
   * readAt: NFC 스레드에서 읽은 시각, armedAt·byButton: 그 읽기 세션을 붙인 시각(elapsedRealtime)과 버튼 세션인지.
   * afterTag·lastTagUrl: 태그를 받은 뒤 스스로 다시 붙인 세션과 그 세션이 받은 스티커 주소(restartReader).
   */
  private fun isRearmEcho(
      text: String,
      readAt: Long,
      armedAt: Long,
      byButton: Boolean,
      afterTag: Boolean,
      lastTagUrl: String?,
  ): Boolean {
    if (byButton) return false
    // 스스로 다시 붙인 세션: 받은 스티커를 알면 그 자리에 남은 그 스티커만 거른다(다른 스티커는 방금 새로 댄 것 → 넘김).
    // 모르면(주소 없는 태그·기록 실패) 아래 「붙인 직후 0.7초」 거르기를 그대로 쓴다.
    if (afterTag && lastTagUrl != null) {
      return text.trim() == lastTagUrl && readAt - armedAt < ARM_ECHO_MS
    }
    if (readAt - armedAt < RESTING_TAG_MS) return true
    if (text.trim() != echoUrl) return false
    return readAt - echoAt < ECHO_MAX_MS && readAt - armedAt < ARM_ECHO_MS
  }

  private fun rememberHandled(url: String) {
    echoUrl = url.trim()
    echoAt = SystemClock.elapsedRealtime()
  }

  /** 스티커 주소를 웹에 넘긴다. JS 가 아직 구독하지 않았으면 보관했다가 구독될 때 보낸다. */
  private fun publishUrl(url: String) {
    val text = url.trim()
    if (text.isEmpty()) return
    if (!observing) {
      queuedUrl = text
      queuedAt = SystemClock.elapsedRealtime()
      return
    }
    queuedUrl = null
    rememberHandled(text)
    emit("tag", text)
  }

  private fun emit(action: String, url: String?) {
    val body = mutableMapOf<String, Any>("action" to action)
    if (url != null) body["url"] = url
    try {
      sendEvent(EVENT, body)
    } catch (_: Exception) {
    }
  }

  companion object {
    const val EVENT = "onNfc"
    private const val SEEN_EXTRA = "expo.modules.goscanfcandroid.SEEN"
    /** 「마지막 처리 스티커」를 되읽기 판정에 쓰는 최대 시간(웹이 늦게 떠 읽기 모드가 늦게 붙는 경우까지). */
    private const val ECHO_MAX_MS = 60_000L
    /** 다시 붙인 뒤 그 자리의 스티커를 곧바로 다시 읽는 데 걸리는 시간보다 넉넉하게. */
    private const val ARM_ECHO_MS = 2_000L
    /** 다시 붙인 직후 이 안에 읽힌 스티커는 붙일 때 이미 닿아 있던 것(읽기 모드는 닿아 있는 스티커를 수백 ms 안에 읽음). */
    private const val RESTING_TAG_MS = 700L
    /** 받은 태그가 떨어졌는지 살피는 간격(watchTagGone). */
    private const val PRESENCE_POLL_MS = 250L
    /** 태그가 이보다 오래 닿아 있으면 살피기를 그만두고 한 번 다시 붙인다(살피는 스레드가 끝없이 돌지 않게). */
    private const val PRESENCE_MAX_MS = 600_000L
    /** JS 구독 전에 읽은 스티커를 들고 있는 최대 시간(앱이 막 켜질 때 구독까지 걸리는 시간보다 넉넉하게). */
    private const val QUEUE_MAX_MS = 5_000L
    /** 기록 요청을 기다리는 최대 시간(관리자 웹이 기다리는 70초와 같게 — 그 안에 댄 스티커는 기록한다). */
    private const val WRITE_MAX_MS = 70_000L

    fun readText(tag: Tag): String? {
      val ndef = Ndef.get(tag) ?: return null
      return try {
        ndef.connect()
        val message = ndef.ndefMessage ?: return null
        firstUri(message)
      } catch (_: Exception) {
        null
      } finally {
        try {
          ndef.close()
        } catch (_: Exception) {
        }
      }
    }

    /** 스티커는 스토어 앱이 열어야 한다(미리보기 앱으로 써도). */
    private const val STORE_PACKAGE = "com.user.gosca"

    /** 주소 뒤에 앱 패키지를 넣어야 처음 댈 때 브라우저 선택 창이 뜨지 않는다. */
    fun writeUrl(tag: Tag, url: String): Boolean {
      val message =
          NdefMessage(
              arrayOf(
                  NdefRecord.createUri(url),
                  NdefRecord.createApplicationRecord(STORE_PACKAGE),
              ),
          )
      val ndef = Ndef.get(tag)
      if (ndef != null) {
        return try {
          ndef.connect()
          if (!ndef.isWritable) return false
          ndef.writeNdefMessage(message)
          true
        } catch (_: Exception) {
          false
        } finally {
          try {
            ndef.close()
          } catch (_: Exception) {
          }
        }
      }
      val formatable = NdefFormatable.get(tag) ?: return false
      return try {
        formatable.connect()
        formatable.format(message)
        true
      } catch (_: Exception) {
        false
      } finally {
        try {
          formatable.close()
        } catch (_: Exception) {
        }
      }
    }

    /** 입실 주소("/nfc/" 가 든 것)인 첫 URI 레코드. 앞에 앱 지정(AAR) 같은 다른 레코드가 있어도 건너뛴다(아이폰과 같음). */
    private fun firstUri(message: NdefMessage): String? {
      for (record in message.records) {
        val text = record.toUri()?.toString() ?: continue
        if (text.contains("/nfc/")) return text
      }
      return null
    }
  }
}
