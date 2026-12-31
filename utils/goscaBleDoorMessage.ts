export const BLE_DOOR_SCAN_TYPE = "GOSCA_BLE_DOOR_SCAN";
export const BLE_DOOR_SCAN_RESULT_TYPE = "GOSCA_BLE_DOOR_SCAN_RESULT";

export const DOOR_RELAY_BLE_SERVICE = "4fafc201-1fb5-459e-8fcc-c5c9c331914b";

export type BleDoorScanRequest = {
  requestId: string;
  serviceUuid: string;
  timeoutMs: number;
};

export function parseBleDoorScanRequest(
  parsed: Record<string, unknown>,
): BleDoorScanRequest | null {
  if (parsed.type !== BLE_DOOR_SCAN_TYPE) return null;
  const requestId =
    typeof parsed.requestId === "string" && parsed.requestId.trim()
      ? parsed.requestId.trim()
      : "";
  if (!requestId) return null;
  const serviceUuid =
    typeof parsed.serviceUuid === "string" && parsed.serviceUuid.trim()
      ? parsed.serviceUuid.trim()
      : DOOR_RELAY_BLE_SERVICE;
  const timeoutRaw = Number(parsed.timeoutMs);
  const timeoutMs = Number.isFinite(timeoutRaw)
    ? Math.min(12_000, Math.max(400, timeoutRaw))
    : 4000;
  return { requestId, serviceUuid, timeoutMs };
}

export function bleDoorScanResultScript(payload: {
  requestId: string;
  ok: boolean;
  names: string[];
}): string {
  const data = JSON.stringify({
    type: BLE_DOOR_SCAN_RESULT_TYPE,
    requestId: payload.requestId,
    ok: payload.ok,
    names: payload.names,
  });
  return `(function(){try{var d=${JSON.stringify(data)};var ev=new MessageEvent('message',{data:d});window.dispatchEvent(ev);document.dispatchEvent(ev);}catch(e){}})();true;`;
}
