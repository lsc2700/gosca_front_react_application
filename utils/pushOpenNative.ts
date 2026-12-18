import AsyncStorage from "@react-native-async-storage/async-storage";
import type { FirebaseMessagingTypes } from "@react-native-firebase/messaging";
import type { Notification } from "@notifee/react-native";
import type { NotificationResponse } from "expo-notifications";
import { normalizePushData, type PushData } from "./pushOpen";

/**
 * 백그라운드(notifee onBackgroundEvent)에서 받은 누름을 앱 화면 쪽으로 넘긴다.
 * 같은 JS 런타임에 앱이 떠 있으면 바로 넘기고, 아니면 저장해 두었다가 앱이 앞으로 올 때 꺼낸다.
 */
const PENDING_KEY = "gosca_pending_push_open_v1";
const MAX_PENDING = 5;

type Listener = (data: PushData) => void;
let listener: Listener | null = null;

export function setPushOpenListener(next: Listener): () => void {
  listener = next;
  return () => {
    if (listener === next) listener = null;
  };
}

export async function rememberPushOpen(data: PushData | null): Promise<void> {
  if (!data) return;
  if (listener) {
    listener(data);
    return;
  }
  try {
    const raw = await AsyncStorage.getItem(PENDING_KEY);
    const list = raw ? (JSON.parse(raw) as PushData[]) : [];
    list.push(data);
    await AsyncStorage.setItem(
      PENDING_KEY,
      JSON.stringify(list.slice(-MAX_PENDING)),
    );
  } catch {
    /* 저장 실패는 누름 하나를 잃을 뿐이다 */
  }
}

export async function takeRememberedPushOpens(): Promise<PushData[]> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_KEY);
    if (!raw) return [];
    await AsyncStorage.removeItem(PENDING_KEY);
    const list = JSON.parse(raw) as unknown;
    return Array.isArray(list)
      ? list.filter((x): x is PushData => !!x && typeof x === "object")
      : [];
  } catch {
    return [];
  }
}

export function pushDataFromRemoteMessage(
  msg: FirebaseMessagingTypes.RemoteMessage | null | undefined,
): PushData | null {
  if (!msg) return null;
  return normalizePushData(msg.data, msg.messageId);
}

export function pushDataFromNotifee(
  notification: Notification | null | undefined,
): PushData | null {
  if (!notification) return null;
  return normalizePushData(notification.data, null);
}

/** 아이폰: OS 가 그린 FCM 알림을 expo-notifications 가 먼저 받는 경우를 위한 보조 입구 */
export function pushDataFromExpoResponse(
  response: NotificationResponse | null | undefined,
): PushData | null {
  if (!response) return null;
  const request = response.notification?.request;
  const trigger = request?.trigger as { payload?: Record<string, unknown> } | null;
  const payload = trigger?.payload;
  if (payload && typeof payload === "object") {
    const fromPayload = normalizePushData(payload, null);
    if (fromPayload) return fromPayload;
  }
  return normalizePushData(request?.content?.data, null);
}
