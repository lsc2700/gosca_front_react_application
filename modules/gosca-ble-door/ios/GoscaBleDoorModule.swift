import CoreBluetooth
import ExpoModulesCore

/** 회원 앱 문열기: ESP door_lock 광고만 본다. GATT 연결·페어링은 하지 않는다. */
public class GoscaBleDoorModule: Module {
  private let scanner = GoscaBleScanner()

  public func definition() -> ModuleDefinition {
    Name("GoscaBleDoor")

    AsyncFunction("scanForService") { (uuid: String, timeoutMs: Double, promise: Promise) in
      let ms = min(max(timeoutMs, 400), 12_000)
      self.scanner.scan(uuid: uuid, timeoutMs: ms) { names in
        promise.resolve(names)
      }
    }
  }
}

private final class GoscaBleScanner: NSObject, CBCentralManagerDelegate {
  private var central: CBCentralManager?
  private var want: CBUUID?
  private var names = Set<String>()
  private var pending: (([String]) -> Void)?
  private var timer: Timer?
  private var readyWork: (() -> Void)?

  func scan(uuid: String, timeoutMs: Double, done: @escaping ([String]) -> Void) {
    stop(send: [])
    pending = done
    names.removeAll()
    want = CBUUID(string: uuid.trimmingCharacters(in: .whitespacesAndNewlines))
    let central = self.central ?? CBCentralManager(delegate: self, queue: .main)
    self.central = central
    let start = { [weak self] in
      guard let self else { return }
      guard central.state == .poweredOn else {
        self.stop(send: [])
        return
      }
      central.scanForPeripherals(withServices: nil, options: [
        CBCentralManagerScanOptionAllowDuplicatesKey: false,
      ])
      self.timer = Timer.scheduledTimer(withTimeInterval: timeoutMs / 1000.0, repeats: false) { [weak self] _ in
        self?.stop(send: Array(self?.names ?? []))
      }
    }
    if central.state == .poweredOn {
      start()
    } else if central.state == .unauthorized || central.state == .unsupported {
      stop(send: [])
    } else {
      readyWork = start
    }
  }

  func centralManagerDidUpdateState(_ central: CBCentralManager) {
    if central.state == .poweredOn {
      let work = readyWork
      readyWork = nil
      work?()
      return
    }
    if pending != nil, central.state == .unauthorized || central.state == .unsupported || central.state == .poweredOff {
      stop(send: [])
    }
  }

  func centralManager(
    _ central: CBCentralManager,
    didDiscover peripheral: CBPeripheral,
    advertisementData: [String: Any],
    rssi RSSI: NSNumber
  ) {
    if !matchesRelay(peripheral: peripheral, advertisementData: advertisementData) { return }
    let found = [
      advertisementData[CBAdvertisementDataLocalNameKey] as? String,
      peripheral.name,
    ]
    .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
    .filter { !$0.isEmpty }
    for name in found { names.insert(name) }
  }

  private func matchesRelay(peripheral: CBPeripheral, advertisementData: [String: Any]) -> Bool {
    let listed = advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID] ?? []
    let overflow = advertisementData[CBAdvertisementDataOverflowServiceUUIDsKey] as? [CBUUID] ?? []
    if let want, listed.contains(want) || overflow.contains(want) { return true }
    let n = (
      (advertisementData[CBAdvertisementDataLocalNameKey] as? String) ?? peripheral.name ?? ""
    )
    .trimmingCharacters(in: .whitespacesAndNewlines)
    .lowercased()
    if n.isEmpty { return false }
    return n.hasPrefix("door_") || n == "door" || n == "door_ctrl" || n == "doorctrl"
  }

  private func stop(send: [String]) {
    timer?.invalidate()
    timer = nil
    readyWork = nil
    if let central, central.state == .poweredOn, central.isScanning {
      central.stopScan()
    }
    let done = pending
    pending = nil
    done?(send)
  }
}
