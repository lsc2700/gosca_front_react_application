import { requireOptionalNativeModule } from "expo";

export type GoscaNfcAndroidEvent = { action?: string; url?: string };

export type GoscaNfcAndroidNative = {
  prepareScan: () => void;
  ensureEnabled: () => void;
  release: () => void;
  prepareWrite: (url: string) => void;
  /** 부팅 뒤 흐른 시간(ms, 잠든 시간 포함). 이 함수가 생기기 전 빌드에는 없다. */
  bootClockMs?: () => number;
  addListener: (
    event: "onNfc",
    listener: (event: GoscaNfcAndroidEvent) => void,
  ) => { remove: () => void };
};

/** 안드로이드 NFC 모듈. 아이폰·모듈이 없는 옛 빌드에서는 null. */
export function goscaNfcAndroid(): GoscaNfcAndroidNative | null {
  return requireOptionalNativeModule<GoscaNfcAndroidNative>("GoscaNfcAndroid");
}
