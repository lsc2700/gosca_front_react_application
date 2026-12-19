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
      next.alertMessage = "아이폰 위쪽을 스티커에 대 주세요"
      self.session = next
      DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self, weak next] in
        guard let self, let next, self.session === next else { return }
        next.begin()
      }
      // 웹은 버튼을 누른 때부터 20초 기다린다. 열기를 미뤘어도 지금부터 19초에 닫아(scan-dismissed)
      // 웹 실패 안내 뒤 늦게 읽히는 일을 막는다.
      DispatchQueue.main.asyncAfter(deadline: .now() + 19) { [weak self, weak next] in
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
    _ = error
    // 읽지 못하고 닫혔으면(취소·시간 초과·오류) 웹이 20초 기다리지 않게 바로 알린다.
    if !delivered {
      onEvent?("scan-dismissed", nil)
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
