import { requireOptionalNativeModule } from "expo";

export type GoscaBleDoorNative = {
  scanForService: (serviceUuid: string, timeoutMs: number) => Promise<string[]>;
};

export function goscaBleDoor(): GoscaBleDoorNative | null {
  return requireOptionalNativeModule<GoscaBleDoorNative>("GoscaBleDoor");
}

export function isBleDoorScanNativeAvailable(): boolean {
  return typeof goscaBleDoor()?.scanForService === "function";
}
