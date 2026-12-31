package expo.modules.goscabledoor

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanRecord
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.UUID

/**
 * 회원 앱 문열기: ESP door_lock 광고만 본다. GATT 연결·페어링은 하지 않는다.
 */
class GoscaBleDoorModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private val names = LinkedHashSet<String>()
  private var scanning = false
  private var scanGen = 0
  private var callback: ScanCallback? = null
  private var pending: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("GoscaBleDoor")

    AsyncFunction("scanForService") { uuid: String, timeoutMs: Double, promise: Promise ->
      main.post { startScan(uuid, timeoutMs.toLong().coerceIn(400, 12_000), promise) }
    }

    OnDestroy { main.post { finish(emptyList()) } }
  }

  @SuppressLint("MissingPermission")
  private fun startScan(uuidRaw: String, timeoutMs: Long, promise: Promise) {
    finish(emptyList())
    scanGen += 1
    val gen = scanGen
    pending = promise
    names.clear()
    val ctx = appContext.reactContext ?: appContext.currentActivity
    if (ctx == null || !hasScanPermission(ctx)) {
      finish(emptyList())
      return
    }
    val adapter = bluetoothAdapter(ctx)
    if (adapter == null || !adapter.isEnabled) {
      finish(emptyList())
      return
    }
    val scanner = adapter.bluetoothLeScanner
    if (scanner == null) {
      finish(emptyList())
      return
    }
    val want = parseUuid(uuidRaw)
    val cb = object : ScanCallback() {
      override fun onScanResult(callbackType: Int, result: ScanResult) {
        collect(result, want)
      }

      override fun onBatchScanResults(results: MutableList<ScanResult>) {
        for (row in results) collect(row, want)
      }
    }
    callback = cb
    scanning = true
    val settings = ScanSettings.Builder()
      .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
      .build()
    try {
      scanner.startScan(null, settings, cb)
    } catch (_: Exception) {
      finish(emptyList())
      return
    }
    main.postDelayed({
      if (gen == scanGen) finish(names.toList())
    }, timeoutMs)
  }

  private fun collect(result: ScanResult, want: UUID?) {
    val record = result.scanRecord ?: return
    if (!matchesRelay(record, result.device.name, want)) return
    val found = listOfNotNull(
      record.deviceName,
      result.device.name,
    ).map { it.trim() }.filter { it.isNotEmpty() }
    if (found.isNotEmpty()) names.addAll(found)
  }

  private fun matchesRelay(record: ScanRecord, deviceName: String?, want: UUID?): Boolean {
    val ids = record.serviceUuids
    if (want != null && ids != null && ids.any { it.uuid == want }) return true
    val n = (record.deviceName ?: deviceName ?: "").trim()
    if (n.isEmpty()) return false
    val lower = n.lowercase()
    return lower.startsWith("door_") || lower == "door" || lower == "door_ctrl" || lower == "doorctrl"
  }

  @SuppressLint("MissingPermission")
  private fun finish(result: List<String>) {
    val cb = callback
    callback = null
    val promise = pending
    pending = null
    if (scanning) {
      scanning = false
      try {
        val ctx = appContext.reactContext ?: appContext.currentActivity
        if (ctx != null && hasScanPermission(ctx)) {
          bluetoothAdapter(ctx)?.bluetoothLeScanner?.stopScan(cb)
        }
      } catch (_: Exception) {
        // ignore
      }
    }
    promise?.resolve(result)
  }

  private fun bluetoothAdapter(ctx: Context): BluetoothAdapter? {
    val manager = ctx.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    return manager?.adapter
  }

  private fun hasScanPermission(ctx: Context): Boolean {
    if (Build.VERSION.SDK_INT >= 31) {
      return ctx.checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) ==
        PackageManager.PERMISSION_GRANTED
    }
    return ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) ==
      PackageManager.PERMISSION_GRANTED
  }

  private fun parseUuid(raw: String): UUID? {
    return try {
      UUID.fromString(raw.trim())
    } catch (_: Exception) {
      null
    }
  }
}
