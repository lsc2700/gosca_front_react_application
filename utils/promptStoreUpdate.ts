import { requireOptionalNativeModule } from "expo";
import { createIosStoreOpener, goscaListing } from "./iosStore";
import Constants from "expo-constants";
import { Alert, Linking, Platform } from "react-native";

export const GOSCA_IOS_STORE_URL = "https://apps.apple.com/kr/app/id1505155896";
export const GOSCA_ANDROID_PLAY_URL =
  "https://play.google.com/store/apps/details?id=com.user.gosca";
export const GOSCA_ANDROID_PREVIEW_URL =
  "https://expo.dev/accounts/gosca/projects/gosca";

const IOS_APP_ID = "1505155896";
const GOSCA_IOS_BUNDLE = "com.gosca.users";
const GOSCA_ANDROID_PACKAGE = "com.user.gosca";

export function parsePlayStoreVersion(html: string): string | null {
  const match = String(html).match(/\[\[\["(\d+\.\d+(?:\.\d+)?)"\]\]/);
  return match?.[1] ?? null;
}

function isGoscaStoreBinary(): boolean {
  if (Platform.OS === "ios") {
    return Constants.expoConfig?.ios?.bundleIdentifier === GOSCA_IOS_BUNDLE;
  }
  return Constants.expoConfig?.android?.package === GOSCA_ANDROID_PACKAGE;
}

function parseVersionParts(version: string): number[] {
  return String(version)
    .split(/[^\d]+/)
    .filter(Boolean)
    .map((part) => Number(part) || 0);
}

export function isVersionNewer(store: string, installed: string): boolean {
  const a = parseVersionParts(store);
  const b = parseVersionParts(installed);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const da = a[i] ?? 0;
    const db = b[i] ?? 0;
    if (da > db) return true;
    if (da < db) return false;
  }
  return false;
}

export function nativeStoreUrl(): string {
  if (Platform.OS === "ios") {
    return GOSCA_IOS_STORE_URL;
  }
  const pkg = Constants.expoConfig?.android?.package;
  if (pkg === "com.gosca.users") {
    return GOSCA_ANDROID_PREVIEW_URL;
  }
  return GOSCA_ANDROID_PLAY_URL;
}

export const guardedIosStore = Platform.OS === "ios" && isGoscaStoreBinary() &&
  Constants.expoConfig?.ios?.infoPlist?.LSApplicationQueriesSchemes?.includes("itms-apps") === true;

const launchIosStore = createIosStoreOpener({
  canOpenURL: url => Linking.canOpenURL(url),
  openURL: url => Linking.openURL(url),
  unavailable: () => Alert.alert(
    "App Store를 열 수 없어요",
    "기기 설정에서 App Store 사용이 허용되어 있는지 확인해 주세요. 스토어를 열 수 있다면 ‘고스카’를 검색해 주세요.",
    [{ text: "확인" }],
  ),
});

export function openNativeStore(): void {
  if (guardedIosStore) {
    void launchIosStore(false);
    return;
  }
  void Linking.openURL(nativeStoreUrl());
}

/** 웹이 보낸 스토어 주소 중 이 앱의 스토어 페이지만 허용한다. 다른 앱·사이트로는 보내지 않는다. */
export function isTrustedStoreUrl(url: unknown): url is string {
  if (typeof url !== "string" || !url.trim()) return false;
  const value = url.trim();
  if (Platform.OS === "ios") {
    return (
      (/^itms-apps:\/\/(apps|itunes)\.apple\.com\//i.test(value) ||
        /^https:\/\/apps\.apple\.com\//i.test(value)) &&
      value.includes(`id${IOS_APP_ID}`)
    );
  }
  const pkg = Constants.expoConfig?.android?.package ?? GOSCA_ANDROID_PACKAGE;
  return (
    (/^market:\/\/details\?/i.test(value) ||
      /^https:\/\/play\.google\.com\/store\/apps\/details\?/i.test(value)) &&
    value.includes(`id=${pkg}`)
  );
}

/**
 * 웹뷰의 GOSCA_OPEN_STORE 처리. 웹이 별점 작성 같은 더 정확한 주소를 보내면 그 주소로,
 * 아니면 기본 스토어 페이지로 연다. 첫 주소가 실패하면 보조 주소를 쓴다.
 */
export async function openStoreFromWeb(payload: {
  url?: unknown;
  fallbackUrl?: unknown;
}): Promise<void> {
  if (guardedIosStore) {
    const review = goscaListing(payload.url) && /[?&]action=write-review(?:&|$)/.test(String(payload.url));
    return launchIosStore(review);
  }
  const candidates = [payload.url, payload.fallbackUrl].filter(isTrustedStoreUrl);
  candidates.push(nativeStoreUrl());
  for (const candidate of candidates) {
    try {
      await Linking.openURL(candidate);
      return;
    } catch {
      /* 다음 주소로 */
    }
  }
}

async function fetchIosStoreVersion(): Promise<string | null> {
  try {
    const res = await fetch(
      `https://itunes.apple.com/kr/lookup?id=${IOS_APP_ID}&t=${Date.now()}`,
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { results?: { version?: string }[] };
    const version = json.results?.[0]?.version;
    return typeof version === "string" && version.trim() ? version.trim() : null;
  } catch {
    return null;
  }
}

// 선택 안내만 제공한다. 공개 목록이나 버전 차이만으로 사용을 막지 않는다.
export async function availableStoreUpdate(): Promise<string | undefined> {
  if (!isGoscaStoreBinary()) return;
  try {
    if (Platform.OS === "android") {
      const code = await requireOptionalNativeModule<{availablePlayBuild?: () => Promise<number | null>}>(
        "GoscaLaunchIntent"
      )?.availablePlayBuild?.();
      return code && Number.isSafeInteger(code) && code > 0 ? String(code) : undefined;
    }
    const installed = Constants.expoConfig?.version;
    const latest = await fetchIosStoreVersion();
    if (installed && latest && /^\d+\.\d+\.\d+$/.test(latest) && isVersionNewer(latest, installed)) return latest;
  } catch { /* 조회 실패 시 아무 안내도 띄우지 않는다. */ }
}
