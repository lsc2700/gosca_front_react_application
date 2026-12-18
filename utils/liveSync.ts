import AsyncStorage from "@react-native-async-storage/async-storage";
import notifee, {
  AndroidImportance,
  AndroidVisibility,
  TriggerType,
} from "@notifee/react-native";
import { Platform } from "react-native";
import * as LiveActivity from "../modules/gosca-live-activity";
import { toContentState } from "./liveActivityState";
import {
  buildLiveCardNotification,
  isLiveStale,
  LIVE_CARD_ID,
  LIVE_CHANNEL_ID,
  nextStageAt,
  parseLive,
  shouldApplyLive,
  type Live,
} from "./liveCard";

/**
 * 이용 현황 라이브 카드 반영 (기획 5-4, 5-5).
 * 들어오는 곳: 서버 푸시 data.live(백그라운드·포그라운드), 웹 GOSCA_LIVE_SYNC.
 * 안드로이드 = notifee 진행 중 알림, 아이폰 = 라이브 액티비티.
 */
const STORE_KEY = "gosca_live_card_v1";

async function loadStored(): Promise<Live | null> {
  try {
    return parseLive(await AsyncStorage.getItem(STORE_KEY));
  } catch {
    return null;
  }
}

async function saveStored(live: Live | null): Promise<void> {
  try {
    if (live && live.state !== "END") {
      await AsyncStorage.setItem(STORE_KEY, JSON.stringify(live));
    } else {
      await AsyncStorage.removeItem(STORE_KEY);
    }
  } catch {
    /* 저장 실패는 다음 동기화에서 맞춘다 */
  }
}

async function ensureLiveChannel(): Promise<void> {
  await notifee.createChannel({
    id: LIVE_CHANNEL_ID,
    name: "이용 현황",
    description: "좌석 입실 대기·이용 중 남은 시간",
    importance: AndroidImportance.LOW,
    visibility: AndroidVisibility.PUBLIC,
    vibration: false,
    badge: false,
  });
}

/**
 * 다음 단계(색이 바뀌는 시각, 마감)에 카드를 다시 그리는 예약.
 * 정확한 알람 권한(SCHEDULE_EXACT_ALARM)은 받지 않는다 → WorkManager 예약이라 몇 분 늦을 수 있다.
 * 시계·글자는 기기가 직접 세므로 늦어도 게이지 색만 조금 늦게 바뀐다.
 */
async function scheduleNextStage(live: Live, nowMs: number): Promise<void> {
  const at = nextStageAt(live, Math.floor(nowMs / 1000));
  if (!at) return;
  const fireMs = at * 1000 + 1000;
  const notification = buildLiveCardNotification(live, fireMs);
  if (!notification) return;
  try {
    await notifee.createTriggerNotification(notification, {
      type: TriggerType.TIMESTAMP,
      timestamp: fireMs,
    });
  } catch {
    /* 예약 실패해도 앱을 열 때·1분 갱신 때 다시 그린다 */
  }
}

async function drawAndroid(live: Live | null, nowMs = Date.now()): Promise<void> {
  if (!live || isLiveStale(live, Math.floor(nowMs / 1000))) {
    await notifee.cancelNotification(LIVE_CARD_ID);
    return;
  }
  const notification = buildLiveCardNotification(live, nowMs);
  if (!notification) {
    await notifee.cancelNotification(LIVE_CARD_ID);
    return;
  }
  await ensureLiveChannel();
  await notifee.displayNotification(notification);
  await scheduleNextStage(live, nowMs);
}

async function applyIos(live: Live, fromBackground: boolean): Promise<void> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (isLiveStale(live, nowSec)) {
    await LiveActivity.end();
    return;
  }
  const state = toContentState(live, nowSec);
  if (!state) {
    await LiveActivity.end();
    return;
  }
  // 백그라운드에서는 새로 시작할 수 없다(서버 push-to-start 가 맡음). 있는 카드만 갱신한다.
  if (fromBackground || !live.pstore) {
    await LiveActivity.update(state);
    return;
  }
  await LiveActivity.start(live.pstore, state);
}

/** live 값 하나를 반영한다. 늦게 온 옛 값은 무시한다. */
export async function syncLive(
  raw: unknown,
  opts: { fromBackground?: boolean } = {},
): Promise<void> {
  const live = parseLive(raw);
  if (!live) return;
  try {
    const prev = await loadStored();
    if (!shouldApplyLive(prev, live)) return;
    await saveStored(live);
    if (Platform.OS === "android") {
      await drawAndroid(live.state === "END" ? null : live);
    } else if (Platform.OS === "ios") {
      await applyIos(live, opts.fromBackground === true);
    }
  } catch (e) {
    console.warn("[gosca] live sync failed", e);
  }
}

/** 푸시 data 에 live 가 있으면 반영 */
export async function syncLiveFromPush(
  data: Record<string, unknown> | undefined | null,
  opts: { fromBackground?: boolean } = {},
): Promise<void> {
  const raw = data?.live;
  if (raw == null || raw === "") return;
  await syncLive(raw, opts);
}

/** 안드로이드: 저장된 카드를 지금 시각으로 다시 그린다(앱이 살아 있을 때 1분마다). */
export async function redrawLiveCard(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    const live = await loadStored();
    if (!live) return;
    if (isLiveStale(live, Math.floor(Date.now() / 1000))) {
      await saveStored(null);
    }
    await drawAndroid(live);
  } catch {
    /* noop */
  }
}

/**
 * 안드로이드: 예약해 둔 카드가 떴을 때(notifee DELIVERED) 다음 단계만 다시 예약한다.
 * 여기서 다시 그리면 DELIVERED 가 또 와서 되풀이되므로 그리지 않는다.
 */
export async function scheduleNextLiveStageFromStore(): Promise<void> {
  if (Platform.OS !== "android") return;
  const live = await loadStored();
  if (!live) return;
  await scheduleNextStage(live, Date.now());
}

/** 1분마다 다시 그리기. 반환값으로 멈춘다. */
export function startLiveCardTicker(intervalMs = 60_000): () => void {
  if (Platform.OS !== "android") return () => {};
  void redrawLiveCard();
  const timer = setInterval(() => {
    void redrawLiveCard();
  }, intervalMs);
  return () => clearInterval(timer);
}
