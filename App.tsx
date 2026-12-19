// import AsyncStorage from "@react-native-async-storage/async-storage";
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
  openStoreFromWeb,
  promptStoreUpdateOnLaunch,
} from "./utils/promptStoreUpdate";
import {
  decideWebViewRecovery,
  hasWebViewPainted,
  isCancelledWebViewLoad,
  rememberWebViewUrl,
  WEBVIEW_LOAD_WATCH_MS,
  WEBVIEW_RECOVERY_WINDOW_MS,
} from "./utils/recoverDeadWebView";
import Constants from "expo-constants";
import { handleNfcWebMessage } from "./utils/nfcTagToken";
import {
  isMemberWebPage,
  isOwnWebUrl,
  memberWebHosts,
  ownWebOrigin,
  pickReloadBase,
  withReloadToken,
} from "./utils/reloadBase";
import {
  acceptNfcLink,
  nfcLinkToken,
  type RecentNfcLink,
} from "./utils/nfcLink";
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
  prepareNfcScan,
  prepareNfcWrite,
  releaseNfc,
  subscribeGoscaNfc,
} from "./utils/goscaNfc";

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

const nativeAppMeta = {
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
  useEffect(() => {
    return subscribeGoscaNfc((event) => {
      // 입실 토큰이 든 태그는 회원 웹에만 넣는다(결제 PG 같은 바깥 페이지가 떠 있으면 버림)
      if (!isOwnWebUrl(currentUriRef.current || url, url)) return;
      // scan-unsupported·scan-dismissed 도 넘긴다 → 웹이 20초 기다리지 않고 바로 안내한다.
      injectNfcToWeb(webviewRef.current, event);
    });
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
  const [bootSplash, setBootSplash] = useState(true);
  const reloadFreshWeb = useCallback(() => {
    // 결제(PG·카드사) 같은 바깥 화면은 다시 열면 결제가 깨진다 → 우리 웹 주소만 그대로, 아니면 시작 주소로.
    const next = withReloadToken(pickReloadBase(currentUriRef.current, url));
    currentUriRef.current = next;
    pageShownRef.current = false;
    setBootSplash(true);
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
      setWebViewSession((prev) => ({ key: prev.key + 1, uri: next }));
    };
    let recentNfcLink: RecentNfcLink = null;
    const openNfcLink = (incoming: string | null) => {
      const token = nfcLinkToken(incoming);
      if (!token) return;
      // 같은 스티커 링크가 곧 다시 오면(처음 실행 때 두 번 옴 등) 무시한다 → 입실·퇴실이 뒤집히지 않게.
      const accepted = acceptNfcLink(recentNfcLink, token, Date.now());
      if (!accepted) return;
      recentNfcLink = accepted;
      const path = `/nfc/${encodeURIComponent(token)}`;
      // 링크는 언제나 입실 화면(NfcEnterPage)으로 연다. 로그인이 필요하면 그 화면이 로그인 뒤 돌아오게 한다.
      // 우리 웹이 떠 있으면 그 화면에서 옮기고, 결제 PG 같은 바깥 화면이면 우리 웹을 새로 연다.
      if (
        pageShownRef.current &&
        webviewRef.current &&
        isMemberWebPage(currentUriRef.current, url)
      ) {
        webviewRef.current.injectJavaScript(
          `(function(){try{location.assign(${JSON.stringify(path)});}catch(e){}})();true;`,
        );
        return;
      }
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
      console.warn("[gosca] remount webview", reason, nextUri);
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
    quietReloadsRef.current = 0;
    remountWebView("user retry");
  }, [remountWebView]);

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
      void promptStoreUpdateOnLaunch();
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
      {Platform.OS === "ios" ? (
        <Pressable
          onPress={reloadFreshWeb}
          style={{
            alignItems: "center",
            justifyContent: "center",
            paddingVertical: 8,
            backgroundColor: "#111827",
          }}
        >
          <Text style={{ color: "#ffffff", fontSize: 15, fontWeight: "700" }}>
            새로고침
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
              try { window.__GOSCA_NATIVE_APP__ = ${JSON.stringify(nativeAppMeta)}; } catch (e) {}
              ${appMsgKeyScript(MEMBER_WEB_HOSTS_FOR_KEY, APP_MSG_KEY)}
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
              noteKeyedWebMessage((parsed as { msgKey?: unknown }).msgKey);
              // 열쇠 없이 받은 것을 웹이 열쇠를 실어 다시 보낸 경우(같은 msgId)는 한 번만 실행한다.
              if (!firstWebMessage((parsed as { msgId?: unknown }).msgId))
                return;
              if (
                handleNfcWebMessage(parsed, {
                  ensure: ensureNfcEnabled,
                  release: releaseNfc,
                  scan: () => {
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
                // 웹이 이벤트를 받을 준비가 됐다(약속 8-4). 그 전에 보낸 것을 다시 보낸다.
                // ack: 회원 웹이 누름 받음 확인(GOSCA_PUSH_OPEN_ACK)을 보낸다는 표시(옛 웹은 없음)
                const readyAck = (parsed as { ack?: unknown }).ack;
                pushOpenQueueRef.current?.webReady(
                  readyAck === true || readyAck === 1,
                  // 안드로이드 nativeEvent.url 은 보낸 문서가 아니라 그 순간의 웹뷰 주소라 판정에 쓰지 않는다
                  Platform.OS === "ios" ? (event.nativeEvent.url ?? "") : "",
                );
                liveTokenRelayRef.current?.webReady();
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
                  granted = await requestExpoNotificationPermission();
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
            const { nativeEvent } = syntheticEvent;
            console.warn("WebView error: ", nativeEvent);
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
            const action = keepOrReloadQuietly(
              String(nativeEvent.description ?? "load error"),
            );
            // 곧 다시 띄우면 오류 화면을 잠깐도 보이지 않는다. 아니면 renderError(연결 안내)가 뜬다.
            if (action === "remount") syntheticEvent.preventDefault();
            // 웹뷰는 오류 뒤 onLoadEnd 도 부른다. 그때 「화면이 그려졌다」로 기록하지 않게 표시한다
            // (그러면 조용한 재시도 횟수·15초 감시가 초기화돼 다시 띄운 뒤 멈춰도 안내가 안 뜬다).
            loadFailedRef.current = true;
          }}
          renderError={() => (
            <ConnectionLostScreen onRetry={retryAfterLoadError} />
          )}
          // injectedJavaScript={`
          //   document.addEventListener('DOMContentLoaded', () => {
          //     window.alert = function(message) {
          //       window.ReactNativeWebView.postMessage(message);
          //     };
          //   });
          // `}
          onNavigationStateChange={(nav: navType) => {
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
            recoverDeadWebView();
          }}
          onRenderProcessGone={() => {
            recoverDeadWebView();
          }}
          onLoadEnd={(event) => {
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
              injectNativeAppMetaIntoWebView(webviewRef.current, nativeAppMeta);
              injectNativeFcmIntoWebView(
                webviewRef.current,
                devicePushTokenRef.current,
              );
            }
            pushOpenQueueRef.current?.webLoaded(loadedOwnWeb, loadedUrl);
            liveTokenRelayRef.current?.webLoaded(loadedOwnWeb);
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
