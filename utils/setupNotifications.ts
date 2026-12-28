import messaging from "@react-native-firebase/messaging";
import * as Notifications from "expo-notifications";
import type { NotificationPermissionsRequest } from "expo-notifications";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createNotificationConsent, explainOnce, notificationTitle, notificationMessage, type ConsentResult } from "./notificationConsent";
import { Alert, AppState, PermissionsAndroid, Platform } from "react-native";
import { ensureNotifeeChannels } from "./groupedNotifications";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** FCM 등록 토큰. iOS APNs(64 hex)·Expo 토큰은 서버에 넣으면 기종별로 실패한다. */
export function isLikelyFcmRegistrationToken(token: string): boolean {
  const t = token.trim();
  if (t.length < 80) return false;
  if (/^ExponentPushToken/i.test(t)) return false;
  if (/^[0-9a-f]{64}$/i.test(t)) return false;
  return true;
}

function iosAllowsRemoteToken(
  perm: Notifications.NotificationPermissionsStatus,
): boolean {
  if (perm.status === "granted" || perm.granted) return true;
  const ios = perm.ios?.status;
  return (
    ios === Notifications.IosAuthorizationStatus.AUTHORIZED ||
    ios === Notifications.IosAuthorizationStatus.PROVISIONAL ||
    ios === Notifications.IosAuthorizationStatus.EPHEMERAL
  );
}

const IOS_PERMISSIONS: NotificationPermissionsRequest = {
  ios: {
    allowAlert: true,
    allowBadge: true,
    allowSound: true,
  },
};

async function ensureAndroidChannels(): Promise<void> {
  if (Platform.OS !== "android") {
    return;
  }
  await Promise.all([
    Notifications.setNotificationChannelAsync("default", {
      name: "고스카 알림",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      sound: "default",
      showBadge: true,
    }),
    Notifications.setNotificationChannelAsync("gosca_admin", {
      name: "관리자 메시지",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      sound: "default",
      showBadge: true,
    }),
    Notifications.setNotificationChannelAsync("gosca_inbox", {
      name: "쪽지",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      sound: "default",
      showBadge: true,
    }),
    Notifications.setNotificationChannelAsync("gosca_system", {
      name: "시스템 메세지",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      sound: "default",
      showBadge: true,
    }),
    Notifications.setNotificationChannelAsync("gosca_chat", {
      name: "채팅 알림",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      sound: "default",
      showBadge: true,
    }),
    Notifications.setNotificationChannelAsync("gosca_purchase", {
      name: "이용권·룸·사물함 구매",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      sound: "default",
      showBadge: true,
    }),
    Notifications.setNotificationChannelAsync("gosca_usage", {
      name: "좌석·사물함 이용",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      sound: "default",
      showBadge: true,
    }),
  ]);
}

async function requestAndroidPostNotifications(): Promise<void> {
  if (Platform.OS !== "android") return;
  const api =
    typeof Platform.Version === "number"
      ? Platform.Version
      : Number.parseInt(String(Platform.Version), 10);
  if (!Number.isFinite(api) || api < 33) return;
  try {
    await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    );
  } catch {
    /* expo-notifications 가 이미 요청한 기기 */
  }
}

async function registerIosForRemote(): Promise<void> {
  if (Platform.OS !== "ios") return;
  try {
    if (!messaging().isDeviceRegisteredForRemoteMessages) {
      await messaging().registerDeviceForRemoteMessages();
    }
  } catch {
    try {
      await messaging().registerDeviceForRemoteMessages();
    } catch {
      /* iOS 18 일부 기종은 이미 등록됨 */
    }
  }
}

/** 최신 iPhone은 APNs 토큰이 늦게 와서 getToken()이 빈 값/에러가 난다. */
async function waitForIosApnsToken(maxMs = 12000): Promise<void> {
  if (Platform.OS !== "ios") return;
  const started = Date.now();
  while (Date.now() - started < maxMs) {
    try {
      const apns = await messaging().getAPNSToken();
      if (typeof apns === "string" && apns.length > 0) return;
    } catch {
      /* keep waiting */
    }
    await sleep(400);
  }
}

async function fetchFcmTokenWithRetry(): Promise<string | null> {
  try {
    await messaging().setAutoInitEnabled(true);
  } catch {
    /* */
  }
  await registerIosForRemote();
  await waitForIosApnsToken();
  for (let i = 0; i < 4; i += 1) {
    try {
      const fcm = await messaging().getToken();
      if (typeof fcm === "string" && isLikelyFcmRegistrationToken(fcm)) {
        return fcm;
      }
    } catch {
      /* retry — 삼성/샤오미/iOS 18 첫 실행 */
    }
    await sleep(500 * (i + 1));
  }
  if (Platform.OS === "android") {
    try {
      const push = await Notifications.getDevicePushTokenAsync();
      const data = push?.data;
      if (typeof data === "string" && isLikelyFcmRegistrationToken(data)) {
        return data;
      }
    } catch {
      /* */
    }
  }
  return null;
}

async function ensureChannels(): Promise<void> {
  await ensureAndroidChannels();
  try {
    await ensureNotifeeChannels();
  } catch {
    /* notifee 미초기화 기기 */
  }
}

const deferredKey = "gosca.notification.deferred.v1";
const ask = createNotificationConsent({
  async status() {
    const cur = await Notifications.getPermissionsAsync();
    if (iosAllowsRemoteToken(cur)) return "granted";
    if (!cur.canAskAgain || (Platform.OS === "android" && Number(Platform.Version) < 33)) return "blocked";
    // Android 13 이상은 첫 요청 전에도 채널이 꺼져 있으면 denied를 반환한다.
    return Platform.OS === "ios" && cur.status === "denied" ? "denied" : "new";
  },
  postponed: async () => (await AsyncStorage.getItem(deferredKey)) === "1",
  postpone: () => AsyncStorage.setItem(deferredKey, "1"),
  explain: () => explainOnce((resolve) => {
    if (AppState.currentState !== "active") { resolve(null); return; }
    Alert.alert(notificationTitle, notificationMessage, [
      { text: "나중에", style: "cancel", onPress: () => resolve(false) },
      { text: "계속", onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  }, (cancel) => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background") cancel();
    });
    return () => sub.remove();
  }),
  async request() {
    if (Platform.OS === "android") {
      await requestAndroidPostNotifications();
      return iosAllowsRemoteToken(await Notifications.getPermissionsAsync());
    }
    return iosAllowsRemoteToken(await Notifications.requestPermissionsAsync(IOS_PERMISSIONS));
  },
});

export async function requestExpoNotificationPermission(): Promise<ConsentResult> {
  await ensureChannels();
  return ask(true);
}

export async function setupAppNotifications(): Promise<void> {
  await ensureChannels();
  if (AppState.currentState !== "active") {
    await new Promise<void>((resolve) => {
      const finish = () => { clearTimeout(timer); subscription.remove(); resolve(); };
      const subscription = AppState.addEventListener("change", (s) => {
        if (s === "active") finish();
      });
      const timer = setTimeout(finish, 10000);
    });
  }
  if (AppState.currentState === "active") await ask(false);
}

/**
 * FCM 등록 토큰 (Android·iOS 공통). google-services / GoogleService-Info 필요.
 * iOS APNs 토큰은 넣지 않는다(서버가 FCM만 보낸다).
 */
export async function fetchDevicePushToken(): Promise<string | null> {
  const perm = await Notifications.getPermissionsAsync();
  if (!iosAllowsRemoteToken(perm)) {
    return null;
  }
  return fetchFcmTokenWithRetry();
}
