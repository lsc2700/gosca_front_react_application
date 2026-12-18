import AsyncStorage from "@react-native-async-storage/async-storage";
import type { FirebaseMessagingTypes } from "@react-native-firebase/messaging";
import type { Notification } from "@notifee/react-native";
import type { NotificationResponse } from "expo-notifications";
import {
  freshPendingPushOpens,
  isRemotePushTrigger,
  normalizePushData,
  type PushData,
} from "./pushOpen";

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

export async function rememberPushOpen(
  data: PushData | null,
  now: number = Date.now(),
): Promise<void> {
  if (!data) return;
  if (listener) {
    listener(data);
    return;
  }
  try {
    const raw = await AsyncStorage.getItem(PENDING_KEY);
    const list = freshPendingPushOpens(raw, now);
    list.push({ data, at: now });
    await AsyncStorage.setItem(
      PENDING_KEY,
      JSON.stringify(list.slice(-MAX_PENDING)),
    );
  } catch {
    /* 저장 실패는 누름 하나를 잃을 뿐이다 */
  }
}

export async function takeRememberedPushOpens(
  now: number = Date.now(),
): Promise<PushData[]> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_KEY);
    if (!raw) return [];
    await AsyncStorage.removeItem(PENDING_KEY);
    return freshPendingPushOpens(raw, now).map((item) => item.data);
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
  const trigger = request?.trigger as
    | { type?: string; payload?: Record<string, unknown> }
    | null
    | undefined;
  // 원격(APNs) 알림만 받는다. 앱이 그린 로컬(notifee) 알림 누름은 notifee 이벤트가 맡는다.
  if (!isRemotePushTrigger(trigger)) return null;
  const payload = trigger?.payload;
  if (payload && typeof payload === "object") {
    const fromPayload = normalizePushData(payload, null);
    if (fromPayload) return fromPayload;
  }
  return normalizePushData(request?.content?.data, null);
}
