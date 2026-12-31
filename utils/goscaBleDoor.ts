import { PermissionsAndroid, Platform } from "react-native";
import type WebView from "react-native-webview";
import {
  goscaBleDoor,
  isBleDoorScanNativeAvailable,
} from "../modules/gosca-ble-door";
import {
  bleDoorScanResultScript,
  parseBleDoorScanRequest,
  type BleDoorScanRequest,
} from "./goscaBleDoorMessage";

export {
  BLE_DOOR_SCAN_RESULT_TYPE,
  BLE_DOOR_SCAN_TYPE,
  DOOR_RELAY_BLE_SERVICE,
  bleDoorScanResultScript,
  parseBleDoorScanRequest,
};
export type { BleDoorScanRequest };
export { isBleDoorScanNativeAvailable };

export function injectBleDoorScanResult(
  web: WebView | null,
  payload: { requestId: string; ok: boolean; names: string[] },
): void {
  if (!web) return;
  web.injectJavaScript(bleDoorScanResultScript(payload));
}

async function ensureBleScanPermission(): Promise<boolean> {
  if (Platform.OS !== "android") return true;
  const sdk = typeof Platform.Version === "number" ? Platform.Version : 0;
  try {
    if (sdk >= 31) {
      const result = await PermissionsAndroid.requestMultiple([
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      ]);
      return (
        result[PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN] ===
        PermissionsAndroid.RESULTS.GRANTED
      );
    }
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
    );
    return result === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

export async function scanDoorRelayNames(
  serviceUuid: string,
  timeoutMs: number,
): Promise<string[]> {
  const native = goscaBleDoor();
  if (typeof native?.scanForService !== "function") return [];
  const allowed = await ensureBleScanPermission();
  if (!allowed) return [];
  const nativeTimeout = Math.max(400, timeoutMs - 350);
  try {
    const names = await native.scanForService(serviceUuid, nativeTimeout);
    if (!Array.isArray(names)) return [];
    return names.filter((n) => typeof n === "string" && n.trim()).map((n) => n.trim());
  } catch {
    return [];
  }
}

export async function handleBleDoorScanWebMessage(
  web: WebView | null,
  parsed: Record<string, unknown>,
): Promise<boolean> {
  const req = parseBleDoorScanRequest(parsed);
  if (!req) return false;
  const names = await scanDoorRelayNames(req.serviceUuid, req.timeoutMs);
  injectBleDoorScanResult(web, {
    requestId: req.requestId,
    ok: names.length > 0,
    names,
  });
  return true;
}
