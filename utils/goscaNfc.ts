import { requireOptionalNativeModule } from "expo";
import { goscaNfcAndroid } from "../modules/gosca-nfc-android";
import { DeviceEventEmitter, NativeModules, Platform } from "react-native";
import type WebView from "react-native-webview";
import { tokenFromNfcTagUrl } from "./nfcTagToken";

export type GoscaNfcEvent = { action?: string; url?: string };

type IosNfc = {
  ensureEnabled: () => void;
  release: () => void;
  prepareScan: () => void;
  prepareWrite: (url: string) => void;
  /** 부팅 뒤 흐른 시간(ms, 잠든 시간 포함). 이 함수가 생기기 전 빌드에는 없다. */
  bootClockMs?: () => number;
  addListener: (
    event: string,
    listener: (event: GoscaNfcEvent) => void,
  ) => { remove: () => void };
};

function iosNfc(): IosNfc | null {
  return requireOptionalNativeModule<IosNfc>("GoscaNfcIos");
}

type AndroidNfcCalls = Pick<
  IosNfc,
  "ensureEnabled" | "release" | "prepareScan" | "prepareWrite"
>;

/** git 밖 옛 android/ 로 만든 빌드의 모듈(옛 MainActivity 가 스티커 인텐트·읽기 모드를 직접 다룸) */
function legacyAndroidNfc(): AndroidNfcCalls | null {
  return (NativeModules.GoscaNfc as AndroidNfcCalls | undefined) ?? null;
}

/**
 * 안드로이드: 옛 android/ 빌드(NativeModules.GoscaNfc 가 있음)면 옛 모듈만 쓴다 — 그 빌드에도 새 Expo 모듈이 자동 연결되지만,
 * 옛 MainActivity 가 스티커 인텐트를 지우고 옛 이벤트로만 보내므로 새 모듈을 쓰면 스티커가 사라진다.
 * 그 밖(EAS·prebuild 로 만든 빌드)은 git 안 Expo 모듈(modules/gosca-nfc-android).
 */
function androidNfc(): AndroidNfcCalls | null {
  return legacyAndroidNfc() ?? goscaNfcAndroid() ?? null;
}

/**
 * 기기 부팅 시계(ms). 잠든 동안에도 흐르고 기기 시계를 바꿔도 흔들리지 않는다(안드로이드 elapsedRealtime,
 * 아이폰 CLOCK_MONOTONIC). 새 NFC 모듈이 없는 옛 빌드면 null → nfcClock 이 벽시계로 잠든 시간을 짐작한다.
 */
export function nativeBootClock(): (() => number) | null {
  const mod =
    Platform.OS === "ios"
      ? iosNfc()
      : Platform.OS === "android"
        ? goscaNfcAndroid()
        : null;
  const read = mod?.bootClockMs;
  if (!mod || typeof read !== "function") return null;
  return () => read.call(mod);
}

/** 안드로이드는 포그라운드 디스패치, 아이폰은 앱이 켜져 있을 때만 읽기 세션. */
export function subscribeGoscaNfc(
  onEvent: (event: GoscaNfcEvent) => void,
): () => void {
  if (Platform.OS === "android") {
    // 옛 android/ 빌드는 옛 이벤트(GoscaNfc), 그 밖은 새 모듈 이벤트(onNfc) — androidNfc() 와 같은 기준
    const native = legacyAndroidNfc() ? null : goscaNfcAndroid();
    const sub = native
      ? native.addListener("onNfc", onEvent)
      : DeviceEventEmitter.addListener("GoscaNfc", onEvent);
    return () => sub.remove();
  }
  if (Platform.OS === "ios") {
    const native = iosNfc();
    if (!native?.addListener) return () => {};
    const sub = native.addListener("onTag", onEvent);
    return () => sub.remove();
  }
  return () => {};
}

export function prepareNfcScan(): boolean {
  if (Platform.OS === "ios") {
    const native = iosNfc();
    if (typeof native?.prepareScan !== "function") return false;
    native.prepareScan();
    return true;
  }
  const android = androidNfc();
  if (typeof android?.prepareScan !== "function") return false;
  android.prepareScan();
  return true;
}

export function ensureNfcEnabled(): void {
  if (Platform.OS === "ios") {
    iosNfc()?.ensureEnabled?.();
    return;
  }
  androidNfc()?.ensureEnabled?.();
}

/** 이 지점은 NFC를 쓰지 않는다. 읽기 세션을 내린다. */
export function releaseNfc(): void {
  if (Platform.OS === "ios") {
    iosNfc()?.release?.();
    return;
  }
  androidNfc()?.release?.();
}

export function prepareNfcWrite(url: string): void {
  if (Platform.OS === "ios") {
    iosNfc()?.prepareWrite?.(url);
    return;
  }
  androidNfc()?.prepareWrite?.(url);
}

function tokenFromTag(url: string | undefined): string {
  return tokenFromNfcTagUrl(url);
}

/** 웹의 subscribeNativeNfc 가 받는 메시지. 앱이 떠 있으면 화면은 그대로 두고, 브라우저만 /nfc/{token} 으로 연다. */
export function injectNfcToWeb(
  web: WebView | null,
  event: GoscaNfcEvent,
): void {
  if (!web || !event.action) return;
  const token = event.action === "tag" ? tokenFromTag(event.url) : "";
  const payload = JSON.stringify({
    type: "GOSCA_NFC",
    action: event.action,
    url: event.url,
    token,
  });
  const script = `(function(){try{var d=${JSON.stringify(payload)};var ev=new MessageEvent('message',{data:d});window.dispatchEvent(ev);document.dispatchEvent(ev);var token=${JSON.stringify(token)};var inApp=!!window.ReactNativeWebView||window.__goscaNfcInApp===true;if(token&&!inApp){var path='/nfc/'+encodeURIComponent(token);var onPage=location.pathname.indexOf('/nfc/')===0&&location.pathname.indexOf('/nfc/register')!==0;if(!onPage&&location.pathname!==path){location.assign(path);}}}catch(e){}})();true;`;
  web.injectJavaScript(script);
}
