import AsyncStorage from "@react-native-async-storage/async-storage";
// import * as Location from "expo-location";
import messaging from "@react-native-firebase/messaging";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Dimensions,
  Keyboard,
  Linking,
  NativeModules,
  Platform,
  Pressable,
  Text,
  View,
} from "react-native";
import { flushWebViewCookies } from "gosca-cookie-flush";
import WebView from "react-native-webview";

import { ConvertUrl } from "@tosspayments/widget-sdk-react-native/src/utils/convertUrl";
import { SafeAreaView } from "react-native-safe-area-context";
import { keyboardBottomPadding } from "./utils/keyboardInset";
import { subscribeKeyboardInset } from "./modules/gosca-keyboard-inset";
import { launchedFromHistory } from "./modules/gosca-launch-intent";
import { goscaListing } from "./utils/iosStore";
import { iosSchemes } from "./constants/iosSchemes";
import { displayGroupedAndroidNotification } from "./utils/groupedNotifications";
import {
  buildOpenInboxNotesScript,
  buildRefreshInboxNotesScript,
  isInboxPushType,
} from "./utils/openInboxFromPush";
import notifee, { EventType } from "@notifee/react-native";
import * as Notifications from "expo-notifications";
import {
  buildPushOpenScript,
  PushOpenQueue,
  PUSH_OPEN_ACK,
  type PushData,
} from "./utils/pushOpen";
import {
  pushDataFromExpoResponse,
  pushDataFromNotifee,
  pushDataFromRemoteMessage,
  setPushOpenListener,
  takeRememberedPushOpens,
} from "./utils/pushOpenNative";
import {
  clearAllLive,
  setLiveOwner,
  startLiveCardTicker,
  syncLive,
  syncLiveFromPush,
} from "./utils/liveSync";
import { parseLiveDeepLink } from "./utils/liveActivityState";
import { LIVE_PRESS_TYPE } from "./utils/liveCard";
import * as LiveActivity from "./modules/gosca-live-activity";
import { buildLiveTokenScript, LiveTokenRelay } from "./utils/liveTokenRelay";
import {
  buildInjectAdMobResultScript,
  buildInjectNotificationPermissionResultScript,
  injectNativeAppMetaIntoWebView,
  injectNativeFcmIntoWebView,
} from "./utils/injectNativeFcmToken";
import {
  fetchDevicePushToken,
  requestExpoNotificationPermission,
  setupAppNotifications,
} from "./utils/setupNotifications";
import { GoscaAdMobBanner } from "./utils/GoscaAdMobBanner";
import { useScreenHealth } from "./utils/useScreenHealth";
import { watchBundle } from "./utils/screenHealth";
import { ConnectionLostScreen } from "./utils/ConnectionLostScreen";
import {
  GoscaAdMobNative,
  type NativeAdController,
  type NativeFeedFrame,
} from "./utils/GoscaAdMobNative";
import { shareReceiptImageFromWebPayload } from "./utils/shareReceiptImageNative";
import { initAdMobAfterTracking } from "./utils/initAdMob";
import { fetchLocationForNearMe } from "./utils/fetchLocationForNearMe";
import {
  guardedIosStore,
  openStoreFromWeb,
  availableStoreUpdate,
} from "./utils/promptStoreUpdate";
import {
  decideWebViewRecovery,
  hasWebViewPainted,
  isCancelledWebViewLoad,
  rememberWebViewUrl,
  WEBVIEW_LOAD_WATCH_MS,
  isBootLogin,
  WEBVIEW_RECOVERY_WINDOW_MS,
} from "./utils/recoverDeadWebView";
import { requireOptionalNativeModule } from "expo";
import {exitPage,offerReview} from "./utils/exitReview";
import Constants from "expo-constants";
import { handleNfcWebMessage } from "./utils/nfcTagToken";
import {
  isOwnWebUrl,
  memberWebHosts,
  ownWebOrigin,
  pickReloadBase,
  withReloadToken,
} from "./utils/reloadBase";
import {
  acceptNfcLink,
  nfcLinkToken,
  nfcTagTaken,
  planNfcTag,
  type RecentNfcLink,
} from "./utils/nfcLink";
import { fallbackNfcClock, makeAppNfcClock } from "./utils/nfcClock";
import {
  makeNfcTagId,
  nfcTagDeliveryScript,
  parseNfcTagResult,
  type NfcTagResult,
} from "./utils/nfcTagDelivery";
import {
  acceptWebMessage,
  APP_MSG_KEY,
  appMsgKeyScript,
  firstWebMessage,
  noteKeyedWebMessage,
} from "./utils/webMessageGate";
import {
  ensureNfcEnabled,
  injectNfcToWeb,
  nativeBootClock,
  prepareNfcScan,
  prepareNfcWrite,
  releaseNfc,
  subscribeGoscaNfc,
  type GoscaNfcEvent,
} from "./utils/goscaNfc";

/** 스티커 넘기기의 시계(부팅 시계 우선, 옛 빌드는 짐작 시계) */
const nfcClock = makeAppNfcClock(nativeBootClock, fallbackNfcClock);

/**
 * 웹이 받을 수 있을 때까지 읽은 스티커를 들고 있는 시간. 마지막으로 읽은 때부터 10초(문 앞에서 기다리는 정도),
 * 다시 대도 처음 읽은 때부터 30초를 넘기지 않는다(자리를 뜬 뒤 늦게 입실·문 열림이 일어나지 않게).
 */
const NFC_TAG_HOLD_MS = 10_000;
const NFC_TAG_MAX_HOLD_MS = 30_000;
/**
 * 'tag' 에 합쳐 둔 링크를 열 수 있는 시간(링크가 온 때부터). 들고 있는 시간(마지막 읽기부터 10초)이 끝나 놓아 줄 때도
 * 링크가 열리도록 그보다 길게, 들고 있는 상한(30초)과 같게 둔다.
 */
const NFC_HELD_LINK_MAX_MS = NFC_TAG_MAX_HOLD_MS;
/** 넣기·최근 스티커 기록을 남겨 두는 시간(거르기 창 10초보다 넉넉히) */
const NFC_TAG_RECORD_KEEP_MS = 30_000;
/** 웹이 아직 받을 수 없을 때(리스너 전·다시 띄우는 중) 다시 넣어 보는 간격 */
const NFC_TAG_RETRY_MS = 400;
/** 넣은 뒤 웹의 답(GOSCA_NFC_TAG_RESULT)을 기다리는 시간. 넘으면 같은 넣기 번호로 다시 넣는다(문서 안에서 한 번만 넘김). */
const NFC_TAG_REPLY_MS = 1_500;
/**
 * 넣고 이만큼 답이 없으면 그 넣기는 끝난 것으로 본다(답 기다리기를 그만둠). 넣는 스크립트는 넘기기 전에 「받음」 답부터
 * 보내므로(nfcTagDelivery) 대개 넘어가지 않은 것이지만, 답이 아주 늦게 올 수도 있어 확정하지는 않는다 → 그 기록에 붙여 둔
 * 링크는 열지 않고 버린다(두 번 처리보다 다시 대기).
 */
const NFC_TAG_SILENT_MS = 3_000;

/** 웹에 넘기려고 들고 있는 스티커. at 은 (마지막으로) 읽은 시각, sentAt 은 마지막으로 넣은 시각(답 기다리는 중), 0 이면 안 넣음. id 는 일회용 넣기 번호. */
type PendingNfcTag = {
  event: GoscaNfcEvent;
  key: string;
  at: number;
  /** 처음 읽은 시각(다시 대도 그대로) */
  firstReadAt: number;
  id: string;
  sentAt: number;
  /** 넣기 차수(다시 넣을 때마다 1 올림). 늦게 온 앞 차수의 「아직」 답을 가려낸다. */
  attempt: number;
  /** 합친 같은 스티커 링크. 이 'tag' 가 넘어가지 않았다고 확정되면 이 링크로 연다. */
  link: NfcHeldLink | null;
  /** 문열기 버튼 차수. 버튼을 누른 뒤 읽은 것은 앞 차수의 답 기다리는 번호를 이어 쓰지 않는다. */
  epoch: number;
};
/**
 * 'tag' 에 합쳐 둔 같은 스티커 링크. at 은 링크가 온 시각 — 여기서 NFC_HELD_LINK_MAX_MS 가 지나면 열지 않고 버린다
 * (답이 아주 늦게 와도 자리를 뜬 뒤 입실·문 열림이 일어나지 않게).
 */
type NfcHeldLink = { url: string; at: number };
/** 넣은 넣기 기록(번호마다, 마지막 차수의 답이 오면 지움). at 은 마지막으로 넣은 시각. */
type SentNfcTag = {
  key: string;
  event: GoscaNfcEvent;
  at: number;
  attempt: number;
  /** 넘어가지 않았다고 확정되면(「아직」·「버림」 답) 열 링크. 「받음」이거나 답 없이 NFC_TAG_SILENT_MS 가 지나면 버린다. */
  link: NfcHeldLink | null;
  epoch: number;
};

interface navType {
  url: string;
  canGoBack: boolean;
}

// interface locationData {
//   platform: string | number | null;
//   accuracy: string | number | null;
//   altitude: string | number | null;
//   altitudeAccuracy: string | number | null;
//   heading: string | number | null;
//   latitude: string | number | null;
//   longitude: string | number | null;
//   speed: string | number | null;
//   timestamp: string | number | null;
//   error?: {
//     code?: number; // 에러 코드
//     message?: string;
//   };
// }

const FALLBACK_WEB_URL = "https://apis.gosca.co.kr/login/gosca";
/** USB 디버그 앱만 로컬 프론트. adb reverse tcp:3000 tcp:3000 이 있어야 폰의 localhost가 PC다. */
const USB_DEBUG_WEB_URL = "http://localhost:3000/login/gosca";
const usbLocal =
  (NativeModules.GoscaNfc as { usbLocal?: boolean } | undefined)?.usbLocal ===
  true;
const url =
  __DEV__ || usbLocal
    ? USB_DEBUG_WEB_URL
    : (Constants.expoConfig?.extra as { webUrl?: string } | undefined)
        ?.webUrl || FALLBACK_WEB_URL;

/** 앱 열쇠를 넣을 회원 웹 호스트 */
const MEMBER_WEB_HOSTS_FOR_KEY = memberWebHosts(url);

const storeReviewModule = requireOptionalNativeModule("ExpoStoreReview");
const nativeAppMeta = {
  guardedIosStore,
  exitReview: !!storeReviewModule,
  /** 이 앱은 회원 웹 전용 메시지에 열쇠(__GOSCA_APP_MSG_KEY__)를 요구한다 → 웹은 열쇠를 기다렸다 실어 보낸다 */
  msgKey: true,
  version: String(Constants.expoConfig?.version ?? "4.1.10"),
  platform: Platform.OS,
  nativeAd: true,
  bundleId: String(
    Platform.OS === "ios"
      ? (Constants.expoConfig?.ios?.bundleIdentifier ?? "com.gosca.users")
      : (Constants.expoConfig?.android?.package ?? "com.gosca.users"),
  ),
};

export default function App() {
  const deviceHeight = Dimensions.get("window").height;
  const deviceWidth = Dimensions.get("window").width;
  const webviewRef = useRef<WebView>(null);
  // 안드로이드: edge-to-edge 라 키보드가 올라와도 창이 줄지 않는다 → 키보드 높이만큼 웹뷰 아래를 비워 입력 칸이 보이게 한다
  // (열린 채 높이만 바뀌어도 따라가게 gosca-keyboard-inset 을 쓰고, 없으면 RN Keyboard 이벤트로 대신한다)
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS !== "android") return undefined;
    const unsubscribe = subscribeKeyboardInset(setKeyboardHeight);
    if (unsubscribe) return unsubscribe;
    const show = Keyboard.addListener("keyboardDidShow", (e) =>
      setKeyboardHeight(e.endCoordinates?.height ?? 0),
    );
    const hide = Keyboard.addListener("keyboardDidHide", () =>
      setKeyboardHeight(0),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const keyboardPad =
    Platform.OS === "android" ? keyboardBottomPadding(keyboardHeight) : 0;
  /**
   * 스티커마다 마지막으로 처리한 기록(시각·경로·받은 문서). 링크(Linking: 꺼진 앱·뒤에 있던 앱에 댄 스티커)와
   * 'tag'(앞에 있는 앱의 읽기 모드·문열기 버튼)가 함께 쓴다 → 같은 스티커가 두 길로 잇달아 와도 10초 안이면 한 번만
   * (입실 직후 두 번째 호출로 퇴실로 뒤집히지 않게). 'tag' 끼리 8초 안 반복은 받은 그 문서에만 넘긴다(planNfcTag).
   * 스티커마다 따로 두어, 늦게 온 다른 스티커의 기록이 앞 기록을 덮지 않게 한다. 문열기 버튼(scan)을 누르면 비운다.
   */
  const recentNfcLinksRef = useRef(
    new Map<string, NonNullable<RecentNfcLink> & { epoch: number }>(),
  );
  /**
   * 그 스티커의 최근 기록. minEpoch 를 주면 그 문열기 버튼 차수보다 앞선 기록은 없는 것으로 본다
   * → 버튼을 누른 뒤 읽은 'tag' 는 방금 처리한 스티커라도 보낸다(링크 거르기는 모든 기록을 그대로 씀).
   */
  const recentNfcLink = (key: string, minEpoch?: number): RecentNfcLink => {
    const now = nfcClock();
    for (const [token, record] of recentNfcLinksRef.current) {
      if (now - record.at > NFC_TAG_RECORD_KEEP_MS)
        recentNfcLinksRef.current.delete(token);
    }
    const record = recentNfcLinksRef.current.get(key);
    if (!record) return null;
    if (minEpoch !== undefined && record.epoch < minEpoch) return null;
    return record;
  };
  /**
   * epoch: 그 처리가 속한 문열기 버튼 차수(늦게 온 답이면 넣을 때의 차수). 같은 스티커의 더 새 차수 기록이 있으면 덮지 않는다
   * (버튼 앞에 넣은 것의 「받음」이 늦게 와 버튼 뒤 기록을 옛 차수로 바꾸면, 다음 'tag' 거르기에서 빠짐).
   */
  const rememberNfcLink = (record: RecentNfcLink, epoch: number) => {
    if (!record) return;
    const prev = recentNfcLinksRef.current.get(record.token);
    if (prev && prev.epoch > epoch) return;
    recentNfcLinksRef.current.set(record.token, { ...record, epoch });
  };
  const pendingNfcTagRef = useRef<PendingNfcTag | null>(null);
  const pendingNfcTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * 웹에 넣고 마지막 차수의 답이 아직 확정되지 않은 넣기(일회용 번호 → 기록). 답은 이 번호로만 받는다(앱 열쇠를 싣지 않음).
   * 들고 있던 것을 바꾸거나 버린 뒤에 「받음」 답이 와도 기록에 남긴다.
   */
  const sentNfcTagsRef = useRef(new Map<string, SentNfcTag>());
  /**
   * 링크를 'tag' 에 합치지 않고 여는 함수(아래 링크 효과가 채움). 웹뷰를 새로 띄워 연다
   * → 그 문서에 밀려 있던 넣기 스크립트가 옛 웹뷰와 함께 사라진다.
   */
  const openNfcLinkRef = useRef<((incoming: string) => void) | null>(null);
  const ownWebShown = () => isOwnWebUrl(currentUriRef.current || url, url);
  /**
   * 웹뷰를 새로 띄우도록 예약했고 새 웹뷰가 아직 붙지 않았는지. 그 사이에는 넣지 않는다
   * (곧 사라질 옛 웹뷰가 받으면 입실 요청이 끊긴 채 「넘김」으로 남음).
   */
  const nfcWebViewSwapRef = useRef(false);
  const dropPendingNfcTag = () => {
    pendingNfcTagRef.current = null;
    if (pendingNfcTimerRef.current) clearTimeout(pendingNfcTimerRef.current);
    pendingNfcTimerRef.current = null;
  };
  /** 오래된 넣기 기록(마지막으로 넣은 지 30초)을 지운다. */
  const pruneSentNfcTags = (now: number) => {
    const sent = sentNfcTagsRef.current;
    for (const [id, entry] of sent) {
      if (now - entry.at > NFC_TAG_RECORD_KEEP_MS) sent.delete(id);
    }
  };
  /** 답을 기다리는 중인(넣은 지 NFC_TAG_SILENT_MS 안, 답 없음) 넣기 기록인지 — 넘어갔을 수도 있다. */
  const nfcTagAwaiting = (entry: SentNfcTag, now: number) =>
    now - entry.at < NFC_TAG_SILENT_MS;
  /** 같은 스티커의 답을 기다리는 넣기 번호(최근 것). epoch 를 주면 그 버튼 차수의 것만. */
  const awaitingNfcTagId = (
    key: string,
    now: number,
    epoch?: number,
  ): string | null => {
    let found: string | null = null;
    for (const [id, entry] of sentNfcTagsRef.current) {
      if (epoch !== undefined && entry.epoch !== epoch) continue;
      if (entry.key === key && nfcTagAwaiting(entry, now)) found = id;
    }
    return found;
  };
  /** 문열기 버튼을 누를 때마다 올린다(PendingNfcTag.epoch). */
  const nfcScanEpochRef = useRef(0);
  /**
   * 들고 있던 것을 끝낸다. 합친 링크는 그 'tag' 가 넘어가지 않았다고 확정될 때만 연다:
   * 넣은 적이 없거나 답이 왔으면(「아직」) 바로, 마지막 넣기의 답을 기다리는 중이면 그 기록에 붙여 두고
   * 답이 「아직」·「버림」으로 오면 연다. 「받음」이거나 답 없이 NFC_TAG_SILENT_MS 가 지나면 버린다
   * (넘어갔을 수 있는 'tag' 와 따로 열면 같은 스티커가 두 번 처리됨 — 입실 직후 퇴실. 두 번 처리보다 다시 대기를 고른다).
   * 결제 PG 같은 바깥 페이지가 떠 있으면 링크도 버린다(진행 중인 결제를 덮지 않게).
   */
  const releasePendingNfcTag = () => {
    const pending = pendingNfcTagRef.current;
    dropPendingNfcTag();
    if (!pending?.link || !ownWebShown()) return;
    const entry = sentNfcTagsRef.current.get(pending.id);
    if (entry) {
      // 답을 기다리는 중이면 붙여 둔다. 답 없이 시간이 지났으면(넘어갔는지 모름) 버리고 알린다.
      if (nfcTagAwaiting(entry, nfcClock())) {
        entry.link = pending.link;
        watchSilentNfcLinks();
      } else {
        noticeUncertainNfcTag();
      }
      return;
    }
    openHeldNfcLink(pending.link);
  };
  const nfcSilentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nfcNoticeAtRef = useRef(-Infinity);
  /**
   * 넘어갔는지 모르는 채 링크를 버렸다 → 사용자에게 알린다(조용히 사라지지 않게). 다시 대라고 하지 않는다
   * (넘어갔다면 다시 댄 것이 퇴실이 됨) — 화면에서 상태를 보고 필요하면 다시 대게 한다. 잇달아 뜨지 않게 5초에 한 번.
   */
  const noticeUncertainNfcTag = () => {
    const now = nfcClock();
    if (now - nfcNoticeAtRef.current < 5_000) return;
    nfcNoticeAtRef.current = now;
    Alert.alert(
      "입실 스티커",
      "스티커 처리 결과를 확인하지 못했습니다. 화면에서 입실 상태를 확인한 뒤, 처리되지 않았으면 스티커를 다시 대 주세요.",
    );
  };
  /**
   * 들고 있지 않은 넣기 기록에 붙여 둔 링크 중 답 없이 NFC_TAG_SILENT_MS 가 지난 것을 버리고 알린다.
   * 남은 것이 있으면 그 시각에 다시 본다.
   */
  const watchSilentNfcLinks = () => {
    if (nfcSilentTimerRef.current) clearTimeout(nfcSilentTimerRef.current);
    nfcSilentTimerRef.current = null;
    const now = nfcClock();
    const pendingId = pendingNfcTagRef.current?.id;
    let next = Infinity;
    let dropped = false;
    for (const [id, entry] of sentNfcTagsRef.current) {
      if (!entry.link || id === pendingId) continue;
      if (nfcTagAwaiting(entry, now)) {
        next = Math.min(next, entry.at + NFC_TAG_SILENT_MS);
        continue;
      }
      entry.link = null;
      dropped = true;
    }
    if (dropped) noticeUncertainNfcTag();
    if (next !== Infinity)
      nfcSilentTimerRef.current = setTimeout(
        watchSilentNfcLinks,
        Math.max(0, next - now) + 50,
      );
  };
  /** 합쳐 둔 링크를 연다. 온 지 30초가 지났거나 바깥 페이지가 떠 있으면 버린다. */
  const openHeldNfcLink = (link: NfcHeldLink) => {
    if (nfcClock() - link.at > NFC_HELD_LINK_MAX_MS || !ownWebShown()) return;
    openNfcLinkRef.current?.(link.url);
  };
  /**
   * 같은 스티커 링크가 왔을 때 그 스티커를 'tag' 로 넘기는 중이면 링크를 그 'tag' 에 합치고 true(따로 열면 두 번 처리될 수 있음).
   * - 들고 있는 같은 스티커가 있으면 거기에 합친다(새로 댄 것이므로 들고 있는 시간을 다시 셈).
   * - 들고 있지 않은 같은 스티커의 넣기가 답을 기다리는 중이면(넘어갔을 수도 있음) 그 기록에 붙인다
   *   → 「아직」·「버림」이면 열고, 「받음」이거나 답 없이 시간이 지나면 버린다.
   * 넘기는 중인 같은 스티커가 없으면 false → 링크로 연다(같은 스티커가 최근 처리됐으면 링크 거르기가 막음).
   */
  const mergeLinkIntoNfcTag = (token: string, incoming: string): boolean => {
    const now = nfcClock();
    const pending = pendingNfcTagRef.current;
    if (pending?.key === token) {
      pending.at = now;
      if (now - pending.firstReadAt > NFC_TAG_MAX_HOLD_MS)
        pending.firstReadAt = now;
      pending.link = { url: incoming, at: now };
      return true;
    }
    // 문열기 버튼을 누른 뒤의 링크는 앞 차수의 넣기에 붙이지 않는다(나중에 그 링크가 열리면 버튼 흐름이 끊김).
    // 앞 차수의 같은 스티커가 답을 기다리는 중이면 false → 부르는 쪽이 열지 않고 알린다.
    const id = awaitingNfcTagId(token, now, nfcScanEpochRef.current);
    const last = id ? sentNfcTagsRef.current.get(id) : undefined;
    if (!last) return false;
    last.link = { url: incoming, at: now };
    watchSilentNfcLinks();
    return true;
  };
  /**
   * 들고 있는 스티커를 웹에 넣어 본다. 받을 수 있는지는 넣는 스크립트가 그 문서 안에서 직접 본다(nfcTagDelivery).
   * 답을 기다리는 중이면 기다리고, 답이 없으면(다시 띄우는 중·빈 문서·바깥 문서 — 넘어가지 않음) 같은 넣기 번호로 다시 넣는다.
   */
  const attemptNfcTag = () => {
    if (pendingNfcTimerRef.current) clearTimeout(pendingNfcTimerRef.current);
    pendingNfcTimerRef.current = null;
    const pending = pendingNfcTagRef.current;
    if (!pending) return;
    const now = nfcClock();
    // 결제 PG 같은 바깥 페이지로 갔으면 버린다(입실 토큰은 회원 웹에만, 합친 링크도 결제 화면을 덮지 않게 버림).
    if (!ownWebShown()) {
      dropPendingNfcTag();
      return;
    }
    // 받을 웹이 오래 없었다 → 끝낸다(자리를 뜬 뒤 늦게 입실·문 열림이 일어나지 않게).
    if (
      now - pending.at > NFC_TAG_HOLD_MS ||
      now - pending.firstReadAt > NFC_TAG_MAX_HOLD_MS
    ) {
      releasePendingNfcTag();
      return;
    }
    const later = (ms: number) => {
      pendingNfcTimerRef.current = setTimeout(attemptNfcTag, ms);
    };
    if (nfcWebViewSwapRef.current) {
      later(NFC_TAG_RETRY_MS);
      return;
    }
    if (pending.sentAt && now - pending.sentAt < NFC_TAG_REPLY_MS) {
      later(NFC_TAG_REPLY_MS - (now - pending.sentAt));
      return;
    }
    const plan = planNfcTag(
      recentNfcLink(pending.key, pending.epoch),
      pending.key,
      pending.at,
    );
    if (!plan.send) {
      releasePendingNfcTag();
      return;
    }
    const web = webviewRef.current;
    if (!web) {
      later(NFC_TAG_RETRY_MS);
      return;
    }
    pending.sentAt = now;
    pending.attempt += 1;
    pruneSentNfcTags(now);
    sentNfcTagsRef.current.set(pending.id, {
      key: pending.key,
      event: pending.event,
      at: now,
      attempt: pending.attempt,
      link: null,
      epoch: pending.epoch,
    });
    web.injectJavaScript(
      nfcTagDeliveryScript({
        id: pending.id,
        attempt: pending.attempt,
        url: pending.event.url,
        onlyDoc: plan.onlyDoc,
        hosts: MEMBER_WEB_HOSTS_FOR_KEY,
      }),
    );
    later(NFC_TAG_REPLY_MS);
  };
  const onNfcTagResult = (result: NfcTagResult) => {
    // 앱이 넣은 번호의 답만 받는다(번호는 스티커마다 새로 만든 일회용 값).
    const sent = sentNfcTagsRef.current.get(result.id);
    if (!sent) return;
    const pending = pendingNfcTagRef.current;
    const isPending = pending?.id === result.id;
    if (result.status === "taken") {
      // 웹이 받았다(어느 차수든) → 들고 있는 것이 바뀌었어도 기록한다(같은 스티커가 링크·tag 로 뒤이어 와도 거르게).
      // 합친 링크는 버린다(이미 처리됨).
      sentNfcTagsRef.current.delete(result.id);
      rememberNfcLink(
        nfcTagTaken(sent.key, nfcClock(), result.doc),
        sent.epoch,
      );
      if (isPending) dropPendingNfcTag();
      return;
    }
    // 그 밖의 답은 마지막 차수의 답만 본다(늦게 온 앞 차수의 「아직」이 뒤 차수의 「받음」을 지우지 않게).
    if (result.attempt !== sent.attempt) return;
    sentNfcTagsRef.current.delete(result.id);
    if (!isPending) {
      // 넘어가지 않았다고 확정 → 붙여 둔 링크를 연다(온 지 30초가 지났거나 바깥 페이지면 버림).
      // 답이 늦게 왔어도 「아직」·「버림」은 그 문서가 넘기지 않았다는 확정 답이므로 연다.
      if (sent.link) openHeldNfcLink(sent.link);
      return;
    }
    if (result.status === "notready") {
      // 웹이 답했다(아직 리스너 전) → 곧 다시 넣는다.
      pending.sentAt = 0;
      if (pendingNfcTimerRef.current) clearTimeout(pendingNfcTimerRef.current);
      pendingNfcTimerRef.current = setTimeout(attemptNfcTag, NFC_TAG_RETRY_MS);
      return;
    }
    releasePendingNfcTag();
  };
  /**
   * 읽은 스티커('tag')를 웹에 넘긴다. 읽기 모드로 읽은 스티커는 링크가 따로 오지 않으므로,
   * 웹이 아직 받을 수 없으면(처음 로딩·다시 띄우는 중·페이지 이동 중) 잠깐 들고 있다가 받을 수 있게 되면 넘긴다.
   */
  const sendNfcTag = (event: GoscaNfcEvent) => {
    const key = nfcLinkToken(event.url) ?? `raw:${event.url ?? ""}`;
    const now = nfcClock();
    const current = pendingNfcTagRef.current;
    if (current?.key === key) {
      // 같은 스티커를 이미 들고 있으면 하나만 넘기되, 다시 댄 때부터 10초를 다시 센다.
      // 처음 읽은 때부터 30초가 지났으면 이번을 새로 댄 것으로 본다(30초 상한도 새로 셈).
      current.at = now;
      if (now - current.firstReadAt > NFC_TAG_MAX_HOLD_MS)
        current.firstReadAt = now;
      return;
    }
    // 다른 스티커를 읽었다 → 마지막으로 댄 이 스티커가 이긴다(링크로 열 때와 같음). 들고 있던 것은 버리고,
    // 다른 스티커의 넣기 기록에 붙여 둔 링크도 버린다(열면 웹뷰를 새로 띄워 이 스티커가 앞 스티커 화면에 넘어가거나,
    // 늦은 「아직」 답으로 열려 이 스티커를 버리고 앞 스티커가 처리됨).
    dropPendingNfcTag();
    for (const entry of sentNfcTagsRef.current.values()) {
      if (entry.key !== key) entry.link = null;
    }
    // 같은 스티커의 넣기가 답을 기다리는 중이면(넘어갔을 수도 있음) 그 번호와 붙여 둔 링크를 이어 쓴다
    // → 새 번호로 또 넘기거나 붙여 둔 링크가 따로 열려 두 번 처리되지 않게(같은 번호는 웹이 한 번만 넘김).
    // 문열기 버튼을 누른 뒤에는 앞 차수의 번호를 이어 쓰지 않는다(넘김으로 적힌 옛 번호면 웹이 「받음」만 답해 버튼 흐름이 멈춤).
    const epoch = nfcScanEpochRef.current;
    const id = awaitingNfcTagId(key, now, epoch);
    const last = id ? sentNfcTagsRef.current.get(id) : undefined;
    if (!last) {
      // 새 번호로 넘긴다 → 앞 차수의 같은 스티커 기록에 붙은 링크는 버린다
      // (앞 것이 넘어갔는지 모르는 채 이번 것과 따로 열리면 두 번 처리될 수 있음).
      for (const entry of sentNfcTagsRef.current.values()) {
        if (entry.key === key) entry.link = null;
      }
    }
    pendingNfcTagRef.current = {
      event,
      key,
      at: now,
      firstReadAt: now,
      id: id && last ? id : makeNfcTagId(),
      sentAt: 0,
      attempt: last ? last.attempt : 0,
      link: last?.link ?? null,
      epoch,
    };
    if (last) last.link = null;
    attemptNfcTag();
  };
  useEffect(() => {
    return subscribeGoscaNfc((event) => {
      // 입실 토큰이 든 태그는 회원 웹에만 넣는다(결제 PG 같은 바깥 페이지가 떠 있으면 버림)
      if (!isOwnWebUrl(currentUriRef.current || url, url)) return;
      if (event.action === "tag") {
        sendNfcTag(event);
        return;
      }
      // scan-unsupported·scan-dismissed 도 넘긴다 → 웹이 20초 기다리지 않고 바로 안내한다.
      injectNfcToWeb(webviewRef.current, event);
    });
    // 넣기 함수들은 ref·고정값만 쓴다(처음 그린 것으로 충분).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const devicePushTokenRef = useRef<string | null>(null);
  /** 푸시 누름 → 웹 GOSCA_PUSH_OPEN. 웹이 뜨기 전 누름은 들고 있다가 onLoadEnd 뒤에 보낸다. */
  const pushOpenQueueRef = useRef<PushOpenQueue | null>(null);
  if (!pushOpenQueueRef.current) {
    pushOpenQueueRef.current = new PushOpenQueue((data: PushData) => {
      webviewRef.current?.injectJavaScript(
        buildPushOpenScript(
          data,
          isInboxPushType(data) ? buildOpenInboxNotesScript() : "",
        ),
      );
    });
  }
  const openFromPush = useCallback((data: PushData | null) => {
    pushOpenQueueRef.current?.push(data);
  }, []);
  /**
   * 웹 goscaLiveActivityToken: 아이폰 라이브 액티비티 토큰(START/ACTIVITY, 약속 8-3)과
   * 이 기기 FCM 토큰(DEVICE, 조용한 갱신을 새 앱 기기에만 보내기 위함).
   */
  const liveTokenRelayRef = useRef<LiveTokenRelay | null>(null);
  if (!liveTokenRelayRef.current) {
    liveTokenRelayRef.current = new LiveTokenRelay((detail) => {
      webviewRef.current?.injectJavaScript(buildLiveTokenScript(detail));
    });
  }
  const setDevicePushToken = useCallback((token: string | null) => {
    if (!token) return;
    devicePushTokenRef.current = token;
    liveTokenRelayRef.current?.setToken("DEVICE", token);
  }, []);
  useEffect(() => {
    return LiveActivity.addTokenListener((event) => {
      if (!event?.token) return;
      liveTokenRelayRef.current?.setToken(event.kind, event.token);
    });
  }, []);
  // 안드로이드 이용 현황 카드: 앱이 앞에 있을 때 1분마다 게이지를 다시 그린다.
  useEffect(() => {
    let stop =
      AppState.currentState === "active" ? startLiveCardTicker() : () => {};
    const sub = AppState.addEventListener("change", (state) => {
      stop();
      stop = state === "active" ? startLiveCardTicker() : () => {};
    });
    return () => {
      stop();
      sub.remove();
    };
  }, []);
  // const [location, setLocation] = useState<locationData>({
  //   platform: Platform.OS,
  //   accuracy: null,
  //   altitude: null,
  //   altitudeAccuracy: null,
  //   heading: null,
  //   latitude: null,
  //   longitude: null,
  //   speed: null,
  //   timestamp: null,
  // });

  const [navState, setNavState] = useState({
    url: "",
    canGoBack: false,
  });
  const currentUriRef = useRef(url);
  /** 이 주소가 회원 웹인지. 주소를 모르면 지금 주소로 본다. */
  const isOwnPage = useCallback(
    (href?: string | null) =>
      isOwnWebUrl(href || currentUriRef.current || url, url),
    [],
  );
  /**
   * 앱 열쇠를 회원 웹 최상위 문서에 넣는다. 안드로이드는 문서 시작 스크립트가 새 문서보다 먼저 돈다는 보장이 없어
   * 화면이 그려질 때와 로드가 끝날 때 한 번 더 넣는다.
   */
  const injectAppMsgKey = useCallback(
    (href?: string | null) => {
      if (!isOwnPage(href)) return;
      webviewRef.current?.injectJavaScript(
        `(function(){${appMsgKeyScript(MEMBER_WEB_HOSTS_FOR_KEY, APP_MSG_KEY)}})();true;`,
      );
    },
    [isOwnPage],
  );
  /** 마지막 onLoadStart 시각(onLoadEnd 가 오면 0). 끝나지 않고 취소된 이동을 알아보는 데 쓴다. */
  const loadPendingSinceRef = useRef(0);
  /**
   * 대기열을 지금 떠 있는 페이지 기준으로 다시 맞춘다.
   * 아이폰은 앱으로 넘어가는 링크(카카오 등)·취소된 이동이 onLoadStart 만 보내고 onLoadEnd 를 보내지 않아
   * 누름이 읽는 중 상태에 갇힐 수 있다(취소 오류 -999 는 onError 도 없음).
   */
  const resyncQueuesToCurrentPage = useCallback(() => {
    loadPendingSinceRef.current = 0;
    const href = currentUriRef.current;
    const own = isOwnWebUrl(href || url, url);
    if (own) injectAppMsgKey(href);
    pushOpenQueueRef.current?.webLoaded(own, href);
    liveTokenRelayRef.current?.webLoaded(own);
  }, [injectAppMsgKey]);
  useEffect(() => {
    // 앱으로 돌아왔는데 2초 넘게 읽기가 끝나지 않았으면 취소된 이동으로 보고 다시 맞춘다
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      const since = loadPendingSinceRef.current;
      if (since && Date.now() - since > 2000) resyncQueuesToCurrentPage();
    });
    return () => sub.remove();
  }, [resyncQueuesToCurrentPage]);
  /** FCM 토큰은 회원 웹이 떠 있을 때만 넣는다(결제 PG 등 바깥 페이지 제외). 회원 웹이 다시 뜨면 onLoadEnd 가 넣는다. */
  const injectFcmToOwnWeb = useCallback(
    (token: string | null) => {
      if (!isOwnPage(currentUriRef.current)) return;
      injectNativeFcmIntoWebView(webviewRef.current, token);
    },
    [isOwnPage],
  );
  const webViewDeathsRef = useRef<number[]>([]);
  const recoveringRef = useRef(false);
  const loadFailedRef = useRef(false);
  const pageShownRef = useRef(false);
  const quietReloadsRef = useRef(0);
  const recoveryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [webViewSession, setWebViewSession] = useState(() => ({
    key: 0,
    uri: url,
  }));
  useEffect(() => {
    // 새 웹뷰가 붙었다 → 미뤄 둔 스티커 넣기를 이어 간다.
    nfcWebViewSwapRef.current = false;
    if (pendingNfcTagRef.current) attemptNfcTag();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webViewSession.key]);
  const [bootSplash, setBootSplash] = useState(true);
  const { connectionLost, warning, maintenance, enabled: healthEnabled } = useScreenHealth(
    url, nativeAppMeta.version, webViewSession.key, webViewSession.uri, webviewRef,
  );
  const updateVersion = useRef<string | undefined>(undefined);
  const reviewBlocked = useRef(true);
  reviewBlocked.current = !!(warning || connectionLost || bootSplash);
  const [pendingLogin, setPendingLogin] = useState<number | null>(null);
  const [slowLogin, setSlowLogin] = useState<number | null>(null);
  useEffect(() => {
    setSlowLogin(null);
    if (pendingLogin === null || pendingLogin !== webViewSession.key) return;
    const timer = setTimeout(() => setSlowLogin(pendingLogin), WEBVIEW_LOAD_WATCH_MS + 5000);
    return () => clearTimeout(timer);
  }, [pendingLogin, webViewSession.key]);
  const canRetryLogin = slowLogin === webViewSession.key && pendingLogin === slowLogin &&
    !bootSplash && isBootLogin(navState.url || webViewSession.uri, url);
  const reloadFreshWeb = useCallback(() => {
    // 결제(PG·카드사) 같은 바깥 화면은 다시 열면 결제가 깨진다 → 우리 웹 주소만 그대로, 아니면 시작 주소로.
    const next = withReloadToken(pickReloadBase(currentUriRef.current, url));
    currentUriRef.current = next;
    pageShownRef.current = false;
    setBootSplash(true);
    nfcWebViewSwapRef.current = true;
    setWebViewSession((prev) => ({ key: prev.key + 1, uri: next }));
  }, []);
  useEffect(() => {
    /**
     * 링크로 웹뷰를 새로 띄운다. 새 페이지이므로 로드 감시·가림막을 처음부터 다시 켠다.
     * 같은 링크의 중복은 부르는 쪽(acceptNfcLink)이 거르므로, 지금 같은 주소여도 다시 연다(이용권 고르기 화면에서 다시 댐 등).
     */
    const remountTo = (next: string) => {
      currentUriRef.current = next;
      pageShownRef.current = false;
      setBootSplash(true);
      nfcWebViewSwapRef.current = true;
      setWebViewSession((prev) => ({ key: prev.key + 1, uri: next }));
    };
    /** viaTag: 'tag' 에 합쳐 두었던 링크를 그 'tag' 가 받지 못하고 끝나 여는 것(다시 합치지 않고 새로 띄움) */
    const openNfcLink = (incoming: string | null, viaTag = false) => {
      const token = nfcLinkToken(incoming);
      if (!token || !incoming) return;
      // 같은 스티커를 회원 웹에 'tag' 로 넘기는 중이면 그 'tag' 에 합친다(따로 열면 두 번 처리될 수 있음).
      if (
        !viaTag &&
        isOwnWebUrl(currentUriRef.current || url, url) &&
        mergeLinkIntoNfcTag(token, incoming)
      )
        return;
      // 합치지 못했는데(바깥 페이지가 떠 있음, 또는 문열기 버튼 앞 차수의 넣기) 같은 스티커의 넣기가 답을 기다리는 중이면
      // (넘어갔을 수도 있음) 열지 않고 알린다(따로 열면 두 번 처리될 수 있고, 결제 화면도 덮지 않게).
      if (!viaTag && awaitingNfcTagId(token, nfcClock())) {
        noticeUncertainNfcTag();
        return;
      }
      // 같은 스티커 링크가 곧 다시 오면(처음 실행 때 두 번 옴, 'tag' 로 처리한 직후 등) 무시한다 → 입실·퇴실이 뒤집히지 않게.
      const accepted = acceptNfcLink(recentNfcLink(token), token, nfcClock());
      if (!accepted) return;
      rememberNfcLink(accepted, nfcScanEpochRef.current);
      // 이 링크가 마지막으로 댄 스티커다 → 들고 있던 'tag' 는 같은 스티커든 다른 스티커든 버린다.
      // - 같은 스티커: 바깥 페이지(결제 PG 등)라 넘기지 못하고 들고 있던 것(그 페이지에는 넘기지 않음).
      // - 다른 스티커: 새로 띄운 /nfc/<이번> 문서에 넘어가면 입실 화면이 앞 스티커로 옮겨 간다.
      // 다른 넣기 기록에 붙여 둔 링크도 버린다(옛 문서의 늦은 「아직」 답으로 열리면 이번 화면을 덮음).
      if (pendingNfcTagRef.current) dropPendingNfcTag();
      for (const entry of sentNfcTagsRef.current.values()) entry.link = null;
      const path = `/nfc/${encodeURIComponent(token)}`;
      // 링크는 언제나 입실 화면(NfcEnterPage)으로 연다. 로그인이 필요하면 그 화면이 로그인 뒤 돌아오게 한다.
      // 웹뷰를 언제나 새로 띄워 연다(결제 PG 같은 바깥 화면이면 우리 웹을 새로 염). 화면 안 이동(location.assign)은 쓰지 않는다
      // → 이동하는 사이 읽힌 다른 스티커 'tag' 가 곧 사라질 옛 문서에 넣어져 「받음」으로 굳은 채 요청이 끊기지 않게
      // (새로 띄우는 동안은 nfcWebViewSwapRef 가 넣기를 막음). 'tag' 쪽에서 넘겨받은 링크(viaTag)도 같다.
      remountTo(`${ownWebOrigin(currentUriRef.current, url)}${path}`);
    };
    /** 라이브 액티비티를 누르면 `<scheme>://live?pstore=` → 웹 이용 현황(약속 8-3) */
    const openLiveLink = (incoming: string | null): boolean => {
      const pstore = parseLiveDeepLink(incoming);
      if (pstore == null) return false;
      if (!pstore) return true;
      // 안드로이드 라이브 카드 누름과 같은 길: 웹(PushOpenHost)이 지점 종류(G·M 등)를 골라 이용 현황을 연다.
      // 처음 실행 때 같은 링크가 두 번 와도 대기열이 내용으로 거른다(3초). 웹이 받을 때까지 대기열이 다시 보낸다.
      pushOpenQueueRef.current?.push({ type: LIVE_PRESS_TYPE, pstore });
      return true;
    };
    openNfcLinkRef.current = (incoming: string) => openNfcLink(incoming, true);
    const openLink = (incoming: string | null) => {
      if (openLiveLink(incoming)) return;
      openNfcLink(incoming);
    };
    void Linking.getInitialURL().then((incoming) => {
      // 최근 앱 목록에서 다시 열면 예전 스티커·링크 주소가 다시 오므로(같은 입실·문 열림 반복) 처리하지 않는다.
      if (launchedFromHistory()) return;
      openLink(incoming);
    });
    const sub = Linking.addEventListener("url", ({ url: incoming }) =>
      openLink(incoming),
    );
    return () => sub.remove();
    // 스티커 넘기기 함수들은 ref·고정값만 쓴다(처음 그린 것으로 충분).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [showAdMobBanner, setShowAdMobBanner] = useState(false);
  const nativeAdRef = useRef<NativeAdController>(null);
  const placeNativeAd = useCallback((frame: NativeFeedFrame | null) => {
    try {
      nativeAdRef.current?.place(frame);
    } catch {
      /* 광고 뷰 실패가 웹뷰 입력을 막지 않게 무시한다. */
    }
  }, []);
  const [adMobReady, setAdMobReady] = useState(false);
  type AdLoadStatus = "loading" | "ok" | "fail";
  const nativeStatusRef = useRef<AdLoadStatus>("loading");
  const bannerStatusRef = useRef<AdLoadStatus>("loading");
  const nativeAskedSlotRef = useRef<string | null>(null);
  const nativeReportedRef = useRef(false);
  const bannerAskedRef = useRef(false);

  const reportAd = useCallback(
    (kind: "native" | "banner", ok: boolean, slot?: string) => {
      webviewRef.current?.injectJavaScript(
        buildInjectAdMobResultScript({ kind, ok, slot }),
      );
    },
    [],
  );

  const onNativeStatus = useCallback(
    (status: AdLoadStatus) => {
      nativeStatusRef.current = status;
      const slot = nativeAskedSlotRef.current;
      if (!slot || status === "loading" || nativeReportedRef.current) return;
      nativeReportedRef.current = true;
      reportAd("native", status === "ok", slot);
      if (status === "fail") {
        nativeAskedSlotRef.current = null;
        placeNativeAd(null);
      }
    },
    [placeNativeAd, reportAd],
  );

  const clearRecoveryTimer = useCallback(() => {
    if (recoveryTimerRef.current) {
      clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }
  }, []);

  const remountWebView = useCallback(
    (reason: string) => {
      clearRecoveryTimer();
      setShowAdMobBanner(false);
      placeNativeAd(null);
      loadFailedRef.current = false;
      pageShownRef.current = false;
      setBootSplash(true);
      recoveringRef.current = true;
      // 입실 화면(/nfc/…)·서버 API·바깥 화면은 다시 열면 요청이 또 나가거나 깨지므로 시작 주소로(pickReloadBase).
      const nextUri = pickReloadBase(currentUriRef.current, url);
      currentUriRef.current = nextUri;
      console.warn("[gosca] remount webview");
      nfcWebViewSwapRef.current = true;
      setWebViewSession((prev) => ({ key: prev.key + 1, uri: nextUri }));
    },
    [clearRecoveryTimer, placeNativeAd, url],
  );

  /** 다시 띄웠으면 "remount", 아니면 "keep"(이미 그려진 화면)·"leave"(더 다시 띄우지 않음). */
  const keepOrReloadQuietly = useCallback(
    (reason: string): "remount" | "keep" | "leave" => {
      clearRecoveryTimer();
      if (pageShownRef.current) {
        console.warn("[gosca] keep page", reason);
        return "keep";
      }
      if (quietReloadsRef.current >= 1) {
        console.warn("[gosca] leave webview up", reason);
        // 더 다시 띄우지 않으니 가림막도 걷어 지금 웹뷰를 보이게 한다.
        setBootSplash(false);
        return "leave";
      }
      quietReloadsRef.current += 1;
      remountWebView(reason);
      return "remount";
    },
    [clearRecoveryTimer, remountWebView],
  );

  /** 연결 안내 화면의 「새로고침」: 조용한 재시도 횟수를 비우고 웹뷰를 다시 띄운다. */
  const retryAfterLoadError = useCallback(() => {
    maintenance.retry();
    quietReloadsRef.current = 0;
    remountWebView("user retry");
  }, [remountWebView, maintenance]);

  const armLoadWatch = useCallback(() => {
    clearRecoveryTimer();
    // 이미 그려진 화면은 광고·탭 이동이 15초를 넘겨도 건드리지 않는다.
    if (pageShownRef.current && !recoveringRef.current) return;
    recoveryTimerRef.current = setTimeout(() => {
      keepOrReloadQuietly("load timed out");
    }, WEBVIEW_LOAD_WATCH_MS);
  }, [clearRecoveryTimer, keepOrReloadQuietly]);

  const recoverDeadWebView = useCallback(() => {
    const decision = decideWebViewRecovery(
      webViewDeathsRef.current,
      Date.now(),
    );
    webViewDeathsRef.current = decision.deaths;
    if (decision.action === "wait") {
      clearRecoveryTimer();
      console.warn("[gosca] renderer crash loop, retry later");
      recoveryTimerRef.current = setTimeout(() => {
        webViewDeathsRef.current = [];
        remountWebView("renderer later");
      }, WEBVIEW_RECOVERY_WINDOW_MS);
      return;
    }
    remountWebView("renderer gone");
  }, [clearRecoveryTimer, remountWebView]);

  const onBannerStatus = useCallback(
    (status: AdLoadStatus) => {
      bannerStatusRef.current = status;
      if (!bannerAskedRef.current || status === "loading") return;
      reportAd("banner", status === "ok");
      if (status === "fail") {
        bannerAskedRef.current = false;
        setShowAdMobBanner(false);
      }
    },
    [reportAd],
  );

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background" || state === "inactive") {
        flushWebViewCookies();
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    let tokenRefreshUnsub: (() => void) | undefined;
    let foregroundMessageUnsub: (() => void) | undefined;
    let openedUnsub: (() => void) | undefined;
    let notifeeUnsub: (() => void) | undefined;
    let expoResponseSub: { remove: () => void } | undefined;
    let disposed = false;
    let appStateSub: { remove: () => void } | undefined;

    // 백그라운드(notifee onBackgroundEvent)에서 저장해 둔 누름
    const pushListenerUnsub = setPushOpenListener(openFromPush);
    const drainRemembered = () => {
      void takeRememberedPushOpens().then((items) => {
        items.forEach((item) => openFromPush(item));
      });
    };
    drainRemembered();
    appStateSub = AppState.addEventListener("change", (state) => {
      if (state === "active") drainRemembered();
    });

    void (async () => {
      // iOS: ATT(광고)와 알림 권한을 동시에 띄우면 최신 기종에서 둘째 창이 안 뜬다.
      // Android: 광고 SDK 초기화가 막혀도 푸시는 진행한다.
      if (Platform.OS === "ios") {
        try {
          await initAdMobAfterTracking();
        } catch {
          /* ATT/광고 실패해도 푸시는 진행 */
        }
        setAdMobReady(true);
        await new Promise((resolve) => setTimeout(resolve, 900));
      } else {
        void initAdMobAfterTracking()
          .catch(() => undefined)
          .finally(() => setAdMobReady(true));
      }
      try {
        await setupAppNotifications();
        const token = await fetchDevicePushToken();
        if (token) {
          setDevicePushToken(token);
          injectFcmToOwnWeb(token);
        }
      } catch {
        /* noop */
      }
      const version = await availableStoreUpdate();
      if (!disposed && version) {
        updateVersion.current = version;
        if (isOwnPage(currentUriRef.current)) {
          const meta = { ...nativeAppMeta, updateVersion: version };
          injectNativeAppMetaIntoWebView(webviewRef.current, meta);
        }
      }
    })();

    tokenRefreshUnsub = messaging().onTokenRefresh((next) => {
      if (typeof next === "string" && next.length > 0) {
        setDevicePushToken(next);
        injectFcmToOwnWeb(next);
      }
    });

    foregroundMessageUnsub = messaging().onMessage(async (remoteMessage) => {
      await syncLiveFromPush(remoteMessage.data);
      // silent="1" 은 displayGroupedAndroidNotification 안에서 거른다.
      await displayGroupedAndroidNotification(remoteMessage);
      if (isInboxPushType(remoteMessage.data)) {
        webviewRef.current?.injectJavaScript(buildRefreshInboxNotesScript());
      }
    });
    // 누름 받는 곳 전부 → openFromPush (중복은 대기열이 거른다)
    openedUnsub = messaging().onNotificationOpenedApp((remoteMessage) => {
      openFromPush(pushDataFromRemoteMessage(remoteMessage));
    });
    void messaging()
      .getInitialNotification()
      .then((remoteMessage) => {
        // 최근 앱 목록에서 다시 열면 예전 알림 누름이 인텐트에 남아 다시 온다 → 처리하지 않는다.
        if (launchedFromHistory()) return;
        openFromPush(pushDataFromRemoteMessage(remoteMessage));
      })
      .catch(() => {
        /* noop */
      });
    // 안드로이드: 앱이 꺼져 있을 때 notifee 알림을 눌러 켠 경우
    void notifee
      .getInitialNotification()
      .then((initial) => {
        if (launchedFromHistory()) return;
        openFromPush(pushDataFromNotifee(initial?.notification));
      })
      .catch(() => {
        /* noop */
      });
    notifeeUnsub = notifee.onForegroundEvent(({ type, detail }) => {
      if (type === EventType.PRESS) {
        openFromPush(pushDataFromNotifee(detail.notification));
      }
    });
    // 아이폰: OS 가 그린 알림의 누름을 expo-notifications 가 먼저 가져가는 경우 대비
    if (Platform.OS === "ios") {
      void Notifications.getLastNotificationResponseAsync()
        .then((response) => openFromPush(pushDataFromExpoResponse(response)))
        .catch(() => {
          /* noop */
        });
      expoResponseSub = Notifications.addNotificationResponseReceivedListener(
        (response) => openFromPush(pushDataFromExpoResponse(response)),
      );
    }

    return () => {
      tokenRefreshUnsub?.();
      foregroundMessageUnsub?.();
      openedUnsub?.();
      notifeeUnsub?.();
      expoResponseSub?.remove();
      appStateSub?.remove();
      disposed = true;
      pushListenerUnsub();
    };
  }, [openFromPush, setDevicePushToken, injectFcmToOwnWeb]);

  const close = () => {
    Alert.alert("종료하시겠어요?", "확인을 누르면 종료합니다.", [
      {
        text: "취소",
        onPress: () => {},
        style: "cancel",
      },
      { text: "확인", onPress: () => BackHandler.exitApp() },
    ]);
  };

  useEffect(() => {
    const handleBackButton = () => {
      if (navState.canGoBack) {
        if (navState.url === url) {
          close();
        } else {
          webviewRef.current?.goBack();
        }
      } else {
        close();
      }
      return true;
    };

    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      handleBackButton,
    );

    return () => {
      subscription.remove(); // ✅ 최신 방식
    };
  }, [navState]);

  // 웹뷰로부터 메시지 수신
  // const onMessage = (event: { nativeEvent: { data: string } }) => {
  //   try {
  //     // JSON 파싱 시도
  //     const message = JSON.parse(event.nativeEvent.data);

  //     // 메시지 객체에 type 속성이 있을 경우 처리
  //     if (message.type === "loaded") {
  //       // React Native에서 웹뷰로 위치 정보 전송
  //       if (webviewRef.current && location) {
  //         webviewRef.current.postMessage(JSON.stringify(location));
  //       } else {
  //         console.error("Error", "Location is not available yet");
  //       }
  //     }
  //   } catch (error) {
  //     // JSON 파싱 실패 시 일반 텍스트 메시지 처리
  //     console.error("Failed to parse message:", error);
  //   }
  // };

  const forceHttps = (toUrl: string) => {
    // 현재 로딩 멈추고, JS로 강제 이동
    webviewRef.current?.stopLoading?.();
    webviewRef.current?.injectJavaScript?.(`
      (function() {
        try { window.location.replace(${JSON.stringify(toUrl)}); } catch(e) {}
      })();
      true;
    `);
  };

  const handleShouldStartLoadWithRequest = (event: any) => {
    const { url } = event;

    if (url === "http://www.gosca.co.kr/login") {
      forceHttps("https://www.gosca.co.kr/login");
      return false; // WebView가 http 로드 못 하게 차단
    }

    if (Platform.OS === "ios") {
      const scheme = url.split(":")[0] + "://"; // URL의 스킴 추출
      if (guardedIosStore && goscaListing(url)) {
        void openStoreFromWeb({ url });
        return false;
      }
      if (iosSchemes.includes(scheme)) {
        Linking.openURL(url)
          .then(() => console.log("URL 성공적으로 열림:", url))
          .catch((err) => {
            console.error("URL 열기에 실패함:", err);
            Alert.alert(
              "앱이 설치되어 있지 않습니다,",
              " 앱 설치 후 다시 시도해주세요.",
            );
          });

        return false; // WebView에서 로드하지 않음
      } else {
        return true;
      }
    } else if (Platform.OS === "android") {
      if (url.startsWith("intent:")) {
        const cvt = new ConvertUrl(url);
        cvt.launchApp().catch(() => {});
        return false; // WebView 로드 금지
      }

      const NON_HTTP =
        /^(tel|mailto|sms|geo|kakaotalk|kakaopay|ispmobile|hdcardappcardansimclick|shinhan-sr-ansimclick|kb-acp|nhappcardansimclick|nhallonepayansimclick|lpayapp|payco|citispay|hanawalletmembers|cloudpay|mpocket\.online\.ansimclick|kftc-bankpay|supertoss|kbbank|liivbank|newliiv|wooripay|citimobileapp|kakaobank):/i;
      // 2) 카드/은행 등 비-HTTP 스킴 → 외부 앱으로
      if (NON_HTTP.test(url)) {
        Linking.openURL(url).catch(() => {});
        return false;
      }

      // 3) 마켓 링크 → 외부로
      if (
        url.startsWith("market://") ||
        url.includes("play.google.com/store/apps")
      ) {
        Linking.openURL(url).catch(() => {});
        return false;
      }

      return true;
    }

    return true;
  };

  // const sendLocationToState = async () => {
  //   if (location.longitude === null || location.latitude === null) {
  //     try {
  //       // 위치 권한 요청
  //       let { status } = await Location.requestForegroundPermissionsAsync();

  //       if (status !== "granted") {
  //         // 알림이 이미 표시된 적이 있는지 확인
  //         const hasShownAlert = await AsyncStorage.getItem(
  //           "hasShownLocationAlert"
  //         );

  //         if (!hasShownAlert) {
  //           // 권한 거부 시 처리
  //           Alert.alert(
  //             "위치 권한 필요",
  //             "위치 권한이 거부되었습니다. 추후 주변 공간을 찾으시려면 설정에서 변경해주세요.",
  //             [
  //               { text: "취소", style: "cancel" },
  //               {
  //                 text: "설정으로 이동",
  //                 onPress: () => Linking.openSettings(),
  //               },
  //             ]
  //           );

  //           // 알림이 표시된 것으로 설정
  //           await AsyncStorage.setItem("hasShownLocationAlert", "true");
  //         }

  //         // 권한 거부 시 location에 에러 정보 저장
  //         setLocation({
  //           platform: Platform.OS,
  //           accuracy: null,
  //           altitude: null,
  //           altitudeAccuracy: null,
  //           heading: null,
  //           latitude: null,
  //           longitude: null,
  //           speed: null,
  //           timestamp: null,
  //           error: {
  //             code: 1,
  //             message: "Permission to access location was denied",
  //           },
  //         });

  //         return; // 함수 종료
  //       }

  //       // 위치 정보 요청
  //       const locationResult = await Location.getCurrentPositionAsync({
  //         accuracy: Location.Accuracy.Balanced, // 정확도 설정
  //       });

  //       // 위치 정보와 플랫폼 정보 병합하여 location 상태에 저장
  //       const locationWithPlatform = {
  //         platform: Platform.OS,
  //         latitude: locationResult.coords.latitude,
  //         longitude: locationResult.coords.longitude,
  //         altitude: locationResult.coords.altitude,
  //         accuracy: locationResult.coords.accuracy,
  //         altitudeAccuracy: locationResult.coords.altitudeAccuracy,
  //         heading: locationResult.coords.heading,
  //         speed: locationResult.coords.speed,
  //         timestamp: locationResult.timestamp, // timestamp 추가
  //       };

  //       setLocation(locationWithPlatform); // location 상태 업데이트
  //     } catch (error) {
  //       // 에러 발생 시 location에 에러 정보 저장
  //       setLocation({
  //         platform: Platform.OS,
  //         accuracy: null,
  //         altitude: null,
  //         altitudeAccuracy: null,
  //         heading: null,
  //         latitude: null,
  //         longitude: null,
  //         speed: null,
  //         timestamp: null,
  //         error: {
  //           code: 0, // 에러 코드
  //           message: "Unknown error occurred while obtaining location", // 에러 메시지
  //         },
  //       });
  //     }
  //   }
  // };

  // useEffect(() => {
  //   sendLocationToState(); // WebView와 상관없이 위치 요청을 한 번만 수행
  // }, []);

  // useEffect(() => {
  //   // 처음 컴포넌트가 마운트될 때만 호출
  //   if (
  //     webviewRef.current &&
  //     (location.longitude !== null || location.latitude !== null)
  //   ) {
  //     webviewRef.current.postMessage(JSON.stringify(location));
  //   }
  // }, [location]);

  return (
    <SafeAreaView
      style={{
        flex: 1,
        width: deviceWidth,
        height: deviceHeight,
      }}
    >
      {!connectionLost && (warning || canRetryLogin) ? (
        <Pressable
          accessibilityRole="button"
          onPress={warning ? () => {
            if (maintenance.allowed()) retryAfterLoadError();
          } : retryAfterLoadError}
          style={{
            alignItems: "center",
            justifyContent: "center",
            minHeight: warning ? 52 : 44,
            paddingVertical: 8,
            backgroundColor: "#111827",
          }}
        >
          <Text style={{ color: "#ffffff", fontSize: 15, fontWeight: "700" }}>
            {warning === "offline" ? "인터넷 연결을 확인해 주세요 · 다시 연결" : warning ? "화면이 응답하지 않아요 · 다시 연결" : "연결이 지연되고 있습니다 · 다시 시도"}
          </Text>
        </Pressable>
      ) : null}
      <View
        style={{
          flex: 1,
          backgroundColor: "#0E50C3",
          paddingBottom: keyboardPad,
        }}
      >
        <WebView
          key={webViewSession.key}
          ref={webviewRef}
          source={{ uri: webViewSession.uri }}
          // 배경색 없는 페이지(짧은 화면·PG 결제창)가 파랗게 보이지 않게 흰색. 파랑은 시작 가림막·바깥 View 에만.
          style={{ flex: 1, backgroundColor: "#ffffff" }}
          javaScriptEnabled={true}
          domStorageEnabled={true}
          originWhitelist={["*"]}
          setSupportMultipleWindows={true}
          javaScriptCanOpenWindowsAutomatically={true}
          injectedJavaScriptBeforeContentLoaded={`
            (function() {
              try { window.__GOSCA_NATIVE_APP__ = ${JSON.stringify({...nativeAppMeta,updateVersion:updateVersion.current})}; } catch (e) {}
              ${appMsgKeyScript(MEMBER_WEB_HOSTS_FOR_KEY, APP_MSG_KEY)}
              ${healthEnabled ? watchBundle : ""}
              var _open = window.open;
              window.open = function(u){
                try {
                  window.ReactNativeWebView.postMessage(JSON.stringify({ __popupOpen__: u }));
                } catch (e) {}
                return null;
              };
            })();
            true;
          `}
          allowsBackForwardNavigationGestures
          onShouldStartLoadWithRequest={handleShouldStartLoadWithRequest}
          mixedContentMode="always"
          cacheEnabled={true}
          sharedCookiesEnabled={true}
          thirdPartyCookiesEnabled={true}
          mediaPlaybackRequiresUserAction={false}
          {...(Platform.OS === "ios"
            ? { allowsInlineMediaPlayback: true as const }
            : {})}
          onMessage={async (event) => {
            try {
              const raw = event.nativeEvent.data;
              let parsed: { type?: string } = {};
              try {
                parsed = JSON.parse(raw) as { type?: string };
              } catch {
                return;
              }
              // 회원 웹 전용 메시지를 결제 PG 같은 바깥 페이지가 보냈으면 무시한다.
              if (
                !acceptWebMessage(
                  parsed.type,
                  event.nativeEvent.url,
                  url,
                  (parsed as { msgKey?: unknown }).msgKey,
                  APP_MSG_KEY,
                  parsed as Record<string, unknown>,
                )
              )
                return;
              if (parsed.type === "GOSCA_SCREEN_STATE") {
                const answer = parsed as {seq?:unknown;state?:unknown};
                maintenance.answer(answer.seq,answer.state);
                return;
              }
              noteKeyedWebMessage((parsed as { msgKey?: unknown }).msgKey);
              // 열쇠 없이 받은 것을 웹이 열쇠를 실어 다시 보낸 경우(같은 msgId)는 한 번만 실행한다.
              if (!firstWebMessage((parsed as { msgId?: unknown }).msgId))
                return;
              const nfcTagResult = parseNfcTagResult(
                parsed as Record<string, unknown>,
              );
              if (nfcTagResult) {
                onNfcTagResult(nfcTagResult);
                return;
              }
              if (
                handleNfcWebMessage(parsed, {
                  ensure: ensureNfcEnabled,
                  release: releaseNfc,
                  scan: () => {
                    // 문열기 버튼: 사용자가 지금 읽으려는 것 → 방금 처리한 스티커라도 이번 읽기는 보낸다.
                    // 버튼 차수를 올린다: 이 뒤에 읽은 'tag' 는 앞 차수의 최근 기록으로 거르지 않고, 앞 차수의 답 기다리는
                    // 번호를 이어 쓰지 않고 새 번호로 넘긴다(넘김으로 적힌 옛 번호면 웹이 「받음」만 답해 버튼 흐름이 멈춤).
                    // 최근 기록·넣기 기록은 지우지 않는다 → 링크 거르기(10초)는 그대로이고, 늦게 온 「받음」도 기록된다.
                    // 들고 있던 것과 합쳐 둔 링크는 버린다: 사용자가 지금 다시 대려는 것이고, 링크를 열면 웹뷰를 새로 띄워
                    // 버튼 흐름(웹의 20초 기다림)이 끊긴다. 넣기 기록에 붙여 둔 링크도 같은 까닭으로 버린다(기록은 남김).
                    dropPendingNfcTag();
                    for (const entry of sentNfcTagsRef.current.values())
                      entry.link = null;
                    nfcScanEpochRef.current += 1;
                    if (!prepareNfcScan()) {
                      // 이 빌드에 읽기 모듈이 없다(안드로이드 EAS 빌드 등) → 웹이 기다리지 않게 바로 알린다.
                      injectNfcToWeb(webviewRef.current, {
                        action: "scan-unsupported",
                      });
                      Alert.alert(
                        "NFC",
                        Platform.OS === "ios"
                          ? "이 아이폰에서는 스티커 읽기를 열지 못했습니다."
                          : "이 앱 버전은 스티커 읽기를 지원하지 않습니다. 화면의 QR 로 입실해 주세요.",
                      );
                    }
                  },
                  write: prepareNfcWrite,
                })
              ) {
                return;
              }
              if (parsed.type === PUSH_OPEN_ACK) {
                // 웹이 그 누름을 받았다 → 더 다시 보내지 않는다
                pushOpenQueueRef.current?.webAck(
                  (parsed as { key?: unknown }).key,
                );
                return;
              }
              if (parsed.type === "GOSCA_WEB_READY") {
                setPendingLogin(null);
                // 웹이 이벤트를 받을 준비가 됐다(약속 8-4). 그 전에 보낸 것을 다시 보낸다.
                // ack: 회원 웹이 누름 받음 확인(GOSCA_PUSH_OPEN_ACK)을 보낸다는 표시(옛 웹은 없음)
                const readyAck = (parsed as { ack?: unknown }).ack;
                pushOpenQueueRef.current?.webReady(
                  readyAck === true || readyAck === 1,
                  // 안드로이드 nativeEvent.url 은 보낸 문서가 아니라 그 순간의 웹뷰 주소라 판정에 쓰지 않는다
                  Platform.OS === "ios" ? (event.nativeEvent.url ?? "") : "",
                );
                liveTokenRelayRef.current?.webReady();
                // 들고 있던 스티커가 있으면 바로 넣어 본다(받을 수 있는지는 넣는 스크립트가 봄).
                if (!pendingNfcTagRef.current?.sentAt) attemptNfcTag();
                return;
              }
              if (parsed.type === "GOSCA_LIVE_SYNC") {
                // 웹이 이용 현황(/api/user/pass)으로 맞춘 카드 값(약속 8-4)
                void syncLive((parsed as { live?: unknown }).live, {
                  source: "web",
                });
                return;
              }
              if (parsed.type === "GOSCA_LIVE_OWNER") {
                // 로그인: 앞 사용자와 다르면 카드를 닫는다.
                // 판정이 끝날 때까지 ACTIVITY 토큰을 웹에 넣지 않는다(그 사이 앞 사람 토큰이 새 사람 계정으로 올라가지 않게).
                const relay = liveTokenRelayRef.current;
                relay?.holdActivity();
                const owner = parsed as { uid?: unknown };
                void setLiveOwner(owner.uid).then(
                  (drop) =>
                    relay?.releaseActivity(
                      drop,
                      owner.uid == null ? "" : String(owner.uid),
                    ),
                  () => relay?.releaseActivity(true, ""),
                );
                return;
              }
              if (parsed.type === "GOSCA_LIVE_CLEAR") {
                // 로그아웃·다른 계정 로그인: 앞 사용자의 이용 현황 카드를 닫는다
                liveTokenRelayRef.current?.dropActivityToken();
                void clearAllLive();
                return;
              }
              if (parsed.type === "GOSCA_HARD_RELOAD") {
                reloadFreshWeb();
                return;
              }
              if (parsed.type === "GOSCA_SYNC_URL") {
                const url = (parsed as { url?: unknown }).url;
                if (typeof url === "string" && url.startsWith("http")) {
                  currentUriRef.current = url;
                }
                return;
              }
              if (parsed.type === "GOSCA_EXIT_REVIEW") {
                const sender=event.nativeEvent.url;
                const page=currentUriRef.current;
                if (!sender || !isOwnPage(sender) || !isOwnPage(page) || !exitPage(page) ||
                  !["com.gosca.users","com.user.gosca"].includes(nativeAppMeta.bundleId) ||
                  !storeReviewModule || reviewBlocked.current) return;
                const StoreReview: typeof import("expo-store-review") = require("expo-store-review");
                const key="gosca.review.attempts.v1";
                void offerReview(
                  () => !reviewBlocked.current && AppState.currentState === "active" && currentUriRef.current === page && pageShownRef.current,
                  StoreReview.isAvailableAsync,
                  () => AsyncStorage.getItem(key),
                  (value) => AsyncStorage.setItem(key,value),
                  StoreReview.requestReview
                );
                return;
              }
              if (parsed.type === "GOSCA_OPEN_STORE") {
                void openStoreFromWeb(
                  parsed as { url?: unknown; fallbackUrl?: unknown },
                );
                return;
              }
              if (parsed.type === "GOSCA_SHARE_RECEIPT_IMAGE") {
                const p = parsed as {
                  type: string;
                  base64?: string;
                  filename?: string;
                };
                const b64 = p.base64;
                const fn = p.filename;
                if (typeof b64 === "string" && b64.length > 20) {
                  void shareReceiptImageFromWebPayload(b64, fn ?? "").catch(
                    () => {
                      Alert.alert(
                        "오류",
                        "영수증을 공유할 수 없습니다. 잠시 후 다시 시도해 주세요.",
                      );
                    },
                  );
                }
                return;
              }
              if (parsed.type === "getLocation") {
                // 웹 「내주변」 탭에서만 위치 동의·조회. 앱 시작 시에는 호출하지 않는다.
                // 위치는 회원 웹이 떠 있을 때만 넣는다(안드로이드 iframe·바깥 페이지로 새지 않게)
                if (!isOwnPage(currentUriRef.current)) return;
                const payload = await fetchLocationForNearMe();
                if (!isOwnPage(currentUriRef.current)) return;
                const raw = JSON.stringify(payload);
                webviewRef.current?.injectJavaScript(
                  `(function(){try{var d=${JSON.stringify(raw)};window.dispatchEvent(new CustomEvent('goscaNativeLocation',{detail:d}));window.dispatchEvent(new MessageEvent('message',{data:d}));}catch(e){}})();true;`,
                );
                return;
              }
              if (parsed.type === "GOSCA_ADMOB_BANNER") {
                const p = parsed as { type: string; visible?: boolean };
                if (p.visible === true) {
                  bannerAskedRef.current = true;
                  if (bannerStatusRef.current === "fail") {
                    bannerAskedRef.current = false;
                    setShowAdMobBanner(false);
                    reportAd("banner", false);
                  } else {
                    setShowAdMobBanner(true);
                    if (bannerStatusRef.current === "ok")
                      reportAd("banner", true);
                  }
                } else {
                  bannerAskedRef.current = false;
                  setShowAdMobBanner(false);
                }
                return;
              }
              if (parsed.type === "GOSCA_ADMOB_NATIVE") {
                const p = parsed as {
                  visible?: boolean;
                  slot?: string;
                  x?: number;
                  y?: number;
                  width?: number;
                  height?: number;
                };
                if (p.visible !== true || !p.slot) {
                  if (
                    p.slot &&
                    nativeAskedSlotRef.current &&
                    nativeAskedSlotRef.current !== p.slot
                  ) {
                    return;
                  }
                  if (nativeAskedSlotRef.current === p.slot) {
                    nativeAskedSlotRef.current = null;
                    nativeReportedRef.current = false;
                  }
                  placeNativeAd(null);
                  return;
                }
                nativeAskedSlotRef.current = p.slot;
                if (nativeStatusRef.current === "fail") {
                  nativeAskedSlotRef.current = null;
                  nativeReportedRef.current = false;
                  placeNativeAd(null);
                  reportAd("native", false, p.slot);
                  // 이번 칸은 비우고, 다음 칸에서 쓸 광고를 다시 받아 본다.
                  nativeAdRef.current?.retry();
                  return;
                }
                placeNativeAd({
                  slot: p.slot,
                  x: Number(p.x) || 0,
                  y: Number(p.y) || 0,
                  width: Number(p.width) || 0,
                  height: Number(p.height) || 0,
                });
                if (
                  nativeStatusRef.current === "ok" &&
                  !nativeReportedRef.current
                ) {
                  nativeReportedRef.current = true;
                  reportAd("native", true, p.slot);
                }
                return;
              }
              if (parsed.type === "GOSCA_REQUEST_NATIVE_FCM") {
                injectFcmToOwnWeb(devicePushTokenRef.current);
                return;
              }
              if (parsed.type === "GOSCA_REQUEST_NOTIFICATION_PERMISSION") {
                let granted = false;
                try {
                  const result = await requestExpoNotificationPermission();
                  if (result === "deferred") {
                    webviewRef.current?.injectJavaScript(
                      buildInjectNotificationPermissionResultScript(false),
                    );
                    return;
                  }
                  granted = result === "granted";
                } catch {
                  granted = false;
                }
                if (granted) {
                  try {
                    const t = await fetchDevicePushToken();
                    if (t) {
                      setDevicePushToken(t);
                      injectFcmToOwnWeb(t);
                    }
                  } catch {
                    /* noop */
                  }
                } else {
                  Alert.alert(
                    "알림을 허용해 주세요",
                    "알림을 허용하지 않으면 이 기기에서는 푸시 알림을 받을 수 없습니다.",
                    [
                      { text: "취소", style: "cancel" },
                      {
                        text: "설정으로 이동",
                        onPress: () => {
                          void Linking.openSettings();
                        },
                      },
                    ],
                  );
                }
                webviewRef.current?.injectJavaScript(
                  buildInjectNotificationPermissionResultScript(granted),
                );
              }
            } catch {
              /* noop */
            }
          }}
          onLoadStart={({ nativeEvent }) => {
            if (!healthEnabled) setPendingLogin(!pageShownRef.current && isBootLogin(nativeEvent.url, url) ? webViewSession.key : null);
            maintenance.start(nativeEvent.url);
            const loadingOwnWeb = isOwnPage(nativeEvent.url);
            loadPendingSinceRef.current = Date.now();
            // 안드로이드 웹뷰는 화면 안 이동(pushState)에도 onLoadStart 를 보내고 onLoadEnd 는 보내지 않아 대기열이 멈춘다.
            // 회원 웹(webReadyResend, 2026-12-19 운영)이 화면 안 이동 뒤·앱 복귀 때 GOSCA_WEB_READY 를 다시 보내 풀어 준다.
            liveTokenRelayRef.current?.webUnloaded(loadingOwnWeb);
            pushOpenQueueRef.current?.webUnloaded(
              nativeEvent.url ?? "",
              loadingOwnWeb,
            );
            loadFailedRef.current = false;
            if (!pageShownRef.current) setBootSplash(true);
            armLoadWatch();
          }}
          onLoadProgress={({ nativeEvent }) => {
            if (!hasWebViewPainted(nativeEvent.progress)) return;
            injectAppMsgKey(nativeEvent.url);
            pageShownRef.current = true;
            clearRecoveryTimer();
            // 화면이 그려졌으면 광고가 로딩 완료를 붙잡아도 가림막을 내린다.
            setBootSplash(false);
          }}
          onError={(syntheticEvent) => {
            setPendingLogin(null);
            const { nativeEvent } = syntheticEvent;
            console.warn("[gosca] WebView load failed", nativeEvent.code);
            const cancelled = isCancelledWebViewLoad({
              code: nativeEvent.code,
              description: nativeEvent.description,
            });
            if (cancelled) {
              console.warn("[gosca] cancelled load ignored");
              // 취소는 오류 화면을 띄우지 않는다(preventDefault 하지 않으면 웹뷰가 오류 화면으로 바꾼다).
              syntheticEvent.preventDefault();
              return;
            }
            setBootSplash(false);
            maintenance.fail("load");
            const action = keepOrReloadQuietly(
              "load error",
            );
            // 곧 다시 띄우면 오류 화면을 잠깐도 보이지 않는다. 아니면 renderError(연결 안내)가 뜬다.
            if (action === "remount") syntheticEvent.preventDefault();
            // 웹뷰는 오류 뒤 onLoadEnd 도 부른다. 그때 「화면이 그려졌다」로 기록하지 않게 표시한다
            // (그러면 조용한 재시도 횟수·15초 감시가 초기화돼 다시 띄운 뒤 멈춰도 안내가 안 뜬다).
            loadFailedRef.current = true;
          }}
          renderError={() => (
            <ConnectionLostScreen onVisible={maintenance.showConnectionError} onRetry={retryAfterLoadError} />
          )}
          // injectedJavaScript={`
          //   document.addEventListener('DOMContentLoaded', () => {
          //     window.alert = function(message) {
          //       window.ReactNativeWebView.postMessage(message);
          //     };
          //   });
          // `}
          onNavigationStateChange={(nav: navType) => {
            if (!healthEnabled && !isBootLogin(nav.url, url)) setPendingLogin(null);
            maintenance.move(nav.url);
            currentUriRef.current = rememberWebViewUrl(
              currentUriRef.current,
              nav.url,
            );
            setNavState((prev) => {
              if (prev.url !== nav.url) {
                setShowAdMobBanner(false);
                placeNativeAd(null);
              }
              return { url: nav.url, canGoBack: nav.canGoBack };
            });
          }}
          onContentProcessDidTerminate={() => {
            maintenance.fail("renderer");
            recoverDeadWebView();
          }}
          onRenderProcessGone={() => {
            maintenance.fail("renderer");
            recoverDeadWebView();
          }}
          onLoadEnd={(event) => {
            setPendingLogin(null);
            clearRecoveryTimer();
            const description = (event.nativeEvent as { description?: string })
              .description;
            loadPendingSinceRef.current = 0;
            if (loadFailedRef.current && description) {
              // 읽기 실패: 대기열이 읽는 중 상태로 멈추지 않게 지금 떠 있는 페이지 기준으로 다시 맞춘다
              resyncQueuesToCurrentPage();
              return;
            }
            loadFailedRef.current = false;
            pageShownRef.current = true;
            quietReloadsRef.current = 0;
            if (recoveringRef.current) {
              recoveringRef.current = false;
              console.warn("[gosca] webview recovered");
            }
            setBootSplash(false);
            flushWebViewCookies();
            // 결제 PG 같은 바깥 페이지에는 앱 정보·FCM 토큰·누름(쪽지 제목·본문)·라이브 토큰을 넣지 않고 들고 있는다.
            const loadedUrl = event.nativeEvent.url || currentUriRef.current;
            const loadedOwnWeb = isOwnPage(loadedUrl);
            if (loadedOwnWeb) {
              injectAppMsgKey(loadedUrl);
              const meta = { ...nativeAppMeta, updateVersion: updateVersion.current };
              injectNativeAppMetaIntoWebView(webviewRef.current, meta);
              injectNativeFcmIntoWebView(
                webviewRef.current,
                devicePushTokenRef.current,
              );
            }
            pushOpenQueueRef.current?.webLoaded(loadedOwnWeb, loadedUrl);
            liveTokenRelayRef.current?.webLoaded(loadedOwnWeb);
            if (loadedOwnWeb && !pendingNfcTagRef.current?.sentAt)
              attemptNfcTag();
          }}
        />
        {/* adMobReady 시점에 preload, 완료 화면 메시지로 visible만 켠다 */}
        {adMobReady ? (
          <GoscaAdMobBanner
            visible={showAdMobBanner}
            onStatus={onBannerStatus}
          />
        ) : null}
        {adMobReady ? (
          <GoscaAdMobNative ref={nativeAdRef} onStatus={onNativeStatus} />
        ) : null}
        {bootSplash ? (
          <View
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: "#0E50C3",
            }}
          >
            <View
              style={{
                width: 88,
                height: 88,
                borderRadius: 44,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: "rgba(255,255,255,0.16)",
              }}
            >
              <ActivityIndicator size="large" color="#ffffff" />
            </View>
            <Text
              style={{
                marginTop: 22,
                color: "#ffffff",
                fontSize: 18,
                fontWeight: "600",
                letterSpacing: -0.2,
              }}
            >
              실행 중이에요
            </Text>
            <Text
              style={{
                marginTop: 8,
                color: "rgba(255,255,255,0.78)",
                fontSize: 14,
                fontWeight: "400",
              }}
            >
              잠시만 기다려 주세요
            </Text>
          </View>
        ) : null}
      </View>
    </SafeAreaView>
  );
}
