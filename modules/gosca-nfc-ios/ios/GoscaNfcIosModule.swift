import CoreNFC
import ExpoModulesCore
import UIKit

/** 앱이 앞에 있을 때 입실 스티커 주소를 읽는다. 아이폰은 이 세션이 있어야 태그를 앱으로 넘긴다. */
public class GoscaNfcIosModule: Module {
  private let reader = GoscaNfcReader()

  public func definition() -> ModuleDefinition {
    Name("GoscaNfcIos")
    Events("onTag")

    AsyncFunction("ensureEnabled") { (promise: Promise) in
      // 지점 진입만으로 세션을 열면 버튼이 무시된다. 시트는 버튼을 누를 때만 연다.
      promise.resolve(nil)
    }

    AsyncFunction("release") { (promise: Promise) in
      self.reader.stop()
      promise.resolve(nil)
    }

    AsyncFunction("prepareScan") { (promise: Promise) in
      self.reader.start { action, url in
        self.emit(action, url)
      }
      promise.resolve(nil)
    }

    Function("prepareWrite") { (url: String) in
      _ = url
      self.sendEvent("onTag", ["action": "write-unsupported"])
    }

    /** 부팅 뒤 흐른 시간(ms). 다윈의 CLOCK_MONOTONIC 은 잠든 동안에도 흐르고 기기 시계를 바꿔도 흔들리지 않는다. */
    Function("bootClockMs") { () -> Double in
      Double(clock_gettime_nsec_np(CLOCK_MONOTONIC)) / 1_000_000
    }
  }

  private func emit(_ action: String, _ url: String?) {
    if let url {
      sendEvent("onTag", ["action": action, "url": url])
    } else {
      sendEvent("onTag", ["action": action])
    }
  }
}

/** Core NFC 델리게이트는 NSObject 여야 한다. Expo Module 에 직접 붙이면 빌드가 거절한다. */
private final class GoscaNfcReader: NSObject, NFCNDEFReaderSessionDelegate {
  private var session: NFCNDEFReaderSession?
  private var onEvent: ((String, String?) -> Void)?
  private var stopped = false
  private var readOk = false
  private var keepReading = false
  /** 앞 창이 닫히는 동안 새 창을 열면 시스템이 바로 거절한다 → 닫은 뒤 이 시각까지는 열기를 미룬다. */
  private var closingUntil = Date.distantPast
  /** 버튼을 누른 때부터 19초. 시스템이 바빠 다시 열어도 웹(20초 기다림)보다 먼저 닫는다. */
  private var scanDeadline = Date.distantPast
  /** 이번 버튼에서 「시스템이 바쁨」으로 거절돼 한 번 다시 열었는지 */
  private var busyRetried = false
  /** 지금 세션의 읽기 창이 실제로 떴는지(readerSessionDidBecomeActive). 뜬 뒤 닫힌 것은 실패 안내를 띄우지 않는다. */
  private var sessionActive = false

  private func markClosing() {
    closingUntil = Date().addingTimeInterval(1.0)
  }
  private let prefixes = [
    "",
    "http://www.",
    "https://www.",
    "http://",
    "https://",
    "tel:",
    "mailto:",
    "ftp://anonymous:anonymous@",
    "ftp://ftp.",
    "ftps://",
    "sftp://",
    "smb://",
    "nfs://",
    "ftp://",
    "dav://",
    "news:",
    "telnet://",
    "imap:",
    "rtsp://",
    "urn:",
    "pop:",
    "sip:",
    "sips:",
    "tftp:",
    "btspp://",
    "btl2cap://",
    "btgoep://",
    "tcpobex://",
    "irdaobex://",
    "file://",
    "urn:epc:id:",
    "urn:epc:tag:",
    "urn:epc:pat:",
    "urn:epc:raw:",
    "urn:epc:",
    "urn:nfc:",
  ]

  // 상태(session·stopped·readOk·onEvent)는 모두 메인 스레드에서만 읽고 바꾼다.
  // Expo AsyncFunction 은 모듈 큐에서 부르므로 start·stop 도 메인으로 넘기고, 세션 델리게이트도 메인 큐로 받는다.
  func start(_ onEvent: @escaping (String, String?) -> Void) {
    DispatchQueue.main.async {
      // 읽는 중인 창이 있으면(버튼 두 번 누름) 새로 열지 않고 그 창을 쓴다.
      if self.session != nil && !self.readOk { return }
      self.stopped = false
      // 앞 세션의 닫힘 콜백이 건너뛰어졌어도(release 뒤) 새 읽기는 처음 상태에서 시작한다.
      self.readOk = false
      self.keepReading = false
      self.busyRetried = false
      self.scanDeadline = Date().addingTimeInterval(19)
      self.onEvent = onEvent
      self.beginSession()
    }
  }

  func stop() {
    DispatchQueue.main.async {
      // 버튼으로 연 읽기 창이 아직 읽는 중이면 release 로 닫지 않는다(웹이 20초 기다리다 오류를 띄우지 않게).
      // 그 창은 읽거나 19초가 지나거나 사용자가 닫으면 scan-dismissed 와 함께 끝난다.
      if self.session != nil && !self.readOk { return }
      self.stopped = true
      if let open = self.session {
        open.invalidate()
        self.markClosing()
      }
      self.session = nil
    }
  }

  private func beginSession() {
    let open = {
      // NFC 입실을 쓰는 앱(고스카)만 GoscaNfcEnabled 를 켠다. 르하임·앤딩은 읽기 권한(entitlement)이 없어 열지 않는다.
      let enabled = Bundle.main.object(forInfoDictionaryKey: "GoscaNfcEnabled") as? Bool ?? false
      guard enabled, NFCNDEFReaderSession.readingAvailable else {
        self.onEvent?("scan-unsupported", nil)
        self.presentUnavailable()
        return
      }
      let previous = self.session
      self.session = nil
      if let previous {
        previous.invalidate()
        self.markClosing()
      }
      let wait = max(0, self.closingUntil.timeIntervalSinceNow)
      let next = NFCNDEFReaderSession(delegate: self, queue: .main, invalidateAfterFirstRead: false)
      self.sessionActive = false
      next.alertMessage = "아이폰 위쪽을 스티커에 대 주세요"
      self.session = next
      DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self, weak next] in
        guard let self, let next, self.session === next else { return }
        next.begin()
      }
      // 웹은 버튼을 누른 때부터 20초 기다린다. 열기를 미뤘거나 다시 열었어도 버튼을 누른 때부터 19초에 닫아(scan-dismissed)
      // 웹 실패 안내 뒤 늦게 읽히는 일을 막는다.
      let closeIn = max(1, self.scanDeadline.timeIntervalSinceNow)
      DispatchQueue.main.asyncAfter(deadline: .now() + closeIn) { [weak self, weak next] in
        guard let self, let next, self.session === next, !self.readOk else { return }
        next.invalidate()
      }
    }
    if Thread.isMainThread {
      open()
    } else {
      DispatchQueue.main.async(execute: open)
    }
  }

  private func presentUnavailable() {
    let alert = UIAlertController(
      title: "NFC",
      message: "스티커 읽기 화면을 열지 못했습니다.",
      preferredStyle: .alert
    )
    alert.addAction(UIAlertAction(title: "확인", style: .default))
    let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    scene?.windows.first { $0.isKeyWindow }?.rootViewController?.present(alert, animated: true)
  }

  func readerSessionDidBecomeActive(_ session: NFCNDEFReaderSession) {
    if session === self.session { sessionActive = true }
  }

  func readerSession(_ session: NFCNDEFReaderSession, didDetectNDEFs messages: [NFCNDEFMessage]) {
    for message in messages {
      if let url = firstUrl(message) {
        deliver(url, session: session)
        return
      }
    }
  }

  func readerSession(_ session: NFCNDEFReaderSession, didDetect tags: [NFCNDEFTag]) {
    guard let tag = tags.first else { return }
    session.connect(to: tag) { error in
      if error != nil {
        // 창을 닫지 않고 다시 대게 한다(닫으면 버튼부터 다시 눌러야 한다).
        session.alertMessage = "스티커를 읽지 못했습니다. 다시 대 주세요"
        session.restartPolling()
        return
      }
      tag.readNDEF { message, _ in
        DispatchQueue.main.async {
          if let message, let url = self.firstUrl(message) {
            self.deliver(url, session: session)
            return
          }
          session.alertMessage = "입실 스티커가 아닙니다. 입실 스티커에 대 주세요"
          session.restartPolling()
        }
      }
    }
  }

  func readerSession(_ session: NFCNDEFReaderSession, didInvalidateWithError error: Error) {
    guard session === self.session else { return }
    if stopped { return }
    markClosing()
    let delivered = readOk
    readOk = false
    keepReading = false
    self.session = nil
    let opened = sessionActive
    sessionActive = false
    if delivered { return }
    // 읽지 못하고 닫혔다 → 웹이 20초 기다리지 않게 바로 알린다. 웹은 scan-dismissed 를 「사용자가 닫음」으로 보고 조용히 끝낸다.
    // 창이 떴다가 닫힌 것(사용자가 닫음·시간 초과·전화나 앱 전환으로 끊김)은 그대로 scan-dismissed.
    if opened {
      onEvent?("scan-dismissed", nil)
      return
    }
    // 창이 뜨지도 못했다.
    switch (error as? NFCReaderError)?.code {
    case .readerSessionInvalidationErrorUserCanceled?,
         .readerSessionInvalidationErrorSessionTimeout?,
         .readerSessionInvalidationErrorFirstNDEFTagRead?:
      // 뜨기 전에 앱이 닫음(19초, release)
      onEvent?("scan-dismissed", nil)
    case .readerSessionInvalidationErrorSystemIsBusy?:
      // 앞 창이 아직 닫히는 중이라 거절됨 → 조금 더 기다렸다 한 번 다시 연다. 다시 열고도 읽을 시간이 남을 때만
      // (19초 마감 직전이면 열기 전에 닫혀 세션이 남을 수 있음). 아니면 조용히 끝낸다(곧 웹 기다림도 끝남).
      if !busyRetried && scanDeadline.timeIntervalSinceNow > 4 {
        busyRetried = true
        closingUntil = Date().addingTimeInterval(1.5)
        beginSession()
      } else {
        onEvent?("scan-dismissed", nil)
      }
    default:
      // 앱이 앞에 있지 않으면(뜨기 전에 홈으로 나가거나 전화를 받아 끊김 — SessionTerminatedUnexpectedly 등) 안내 없이 끝낸다.
      // 앞에 있는데 끊겼으면(프로필에 NFC 기능 없음·시스템 오류) 아래 안내를 띄운다.
      if UIApplication.shared.applicationState != .active {
        onEvent?("scan-dismissed", nil)
        return
      }
      // 권한 없음(프로필에 NFC 기능 없음)·기능 없음 → 안내하고 웹이 조용히 끝내게 알린다.
      onEvent?("scan-unsupported", nil)
      presentUnavailable()
    }
  }

  private func deliver(_ url: String, session: NFCNDEFReaderSession) {
    DispatchQueue.main.async {
      self.readOk = true
      self.onEvent?("tag", url)
      session.alertMessage = "확인했습니다"
      session.invalidate()
      self.markClosing()
    }
  }

  private func firstUrl(_ message: NFCNDEFMessage) -> String? {
    for record in message.records {
      if let text = payloadText(record), text.contains("/nfc/") {
        return text
      }
    }
    return nil
  }

  private func payloadText(_ record: NFCNDEFPayload) -> String? {
    if record.typeNameFormat == .nfcWellKnown,
       String(data: record.type, encoding: .utf8) == "U",
       !record.payload.isEmpty
    {
      let code = Int(record.payload[0])
      let prefix = code >= 0 && code < prefixes.count ? prefixes[code] : ""
      let rest = String(data: record.payload.dropFirst(), encoding: .utf8) ?? ""
      return prefix + rest
    }
    return String(data: record.payload, encoding: .utf8)
  }
}
