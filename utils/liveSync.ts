import AsyncStorage from "@react-native-async-storage/async-storage";
import notifee, {
  AndroidImportance,
  AndroidVisibility,
  TriggerType,
} from "@notifee/react-native";
import { Platform } from "react-native";
import * as LiveActivity from "../modules/gosca-live-activity";
import { toContentState } from "./liveActivityState";
import { createSerialQueue } from "./serialQueue";
import {
  ownerAcceptLive,
  ownerOnLogin,
  ownerOnLogout,
  parseLiveOwner,
  type LiveOwnerState,
} from "./liveOwner";
import {
  closedEnd,
  decideLive,
  isLiveStale,
  LIVE_CARD_ID,
  LIVE_CHANNEL_ID,
  parseLive,
  planAndroidLive,
  planNextStage,
  type AndroidLiveAction,
  type LiveSource,
  type StoredLive,
} from "./liveCard";

/** 푸시·웹·1분 갱신·예약이 같은 저장값을 읽고 쓰므로 차례대로 돌린다(늦게 끝난 옛 값이 END 를 덮지 않게). */
const liveSerial = createSerialQueue();

/**
 * 이용 현황 라이브 카드 반영 (기획 5-4, 5-5).
 * 들어오는 곳: 서버 푸시 data.live(백그라운드·포그라운드), 웹 GOSCA_LIVE_SYNC.
 * 안드로이드 = notifee 진행 중 알림, 아이폰 = 라이브 액티비티.
 */
const STORE_KEY = "gosca_live_card_v1";
const OWNER_KEY = "gosca_live_owner_v1";

async function loadOwner(): Promise<LiveOwnerState> {
  try {
    return parseLiveOwner(await AsyncStorage.getItem(OWNER_KEY));
  } catch {
    return parseLiveOwner(null);
  }
}

async function saveOwner(owner: LiveOwnerState): Promise<void> {
  try {
    await AsyncStorage.setItem(OWNER_KEY, JSON.stringify(owner));
  } catch {
    /* 다음 로그인·로그아웃 때 다시 맞춘다 */
  }
}

async function loadStored(): Promise<StoredLive | null> {
  try {
    const raw = await AsyncStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const live = parseLive(raw);
    if (!live) return null;
    const meta = JSON.parse(raw) as { source?: unknown; receivedAt?: unknown };
    const stored: StoredLive = { ...live };
    if (meta.source === "push" || meta.source === "web")
      stored.source = meta.source;
    if (typeof meta.receivedAt === "number")
      stored.receivedAt = meta.receivedAt;
    return stored;
  } catch {
    return null;
  }
}

/** END 도 지우지 않고 남긴다(늦게 온 옛 값이 카드를 되살리지 못하게). */
async function saveStored(live: StoredLive): Promise<void> {
  try {
    await AsyncStorage.setItem(STORE_KEY, JSON.stringify(live));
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
 * planAndroidLive 의 할 일을 실행한다.
 * 다음 단계 예약은 정확한 알람 권한(SCHEDULE_EXACT_ALARM)을 받지 않는다 → WorkManager 예약이라 몇 분 늦을 수 있다.
 * 시계·글자는 기기가 직접 세므로 늦어도 게이지 색만 조금 늦게 바뀐다.
 */
async function runAndroid(actions: AndroidLiveAction[]): Promise<void> {
  for (const action of actions) {
    try {
      if (action.kind === "cancelTrigger") {
        await notifee.cancelTriggerNotification(LIVE_CARD_ID);
      } else if (action.kind === "cancel") {
        await notifee.cancelNotification(LIVE_CARD_ID);
      } else if (action.kind === "display") {
        await ensureLiveChannel();
        await notifee.displayNotification(action.notification);
      } else {
        await notifee.createTriggerNotification(action.notification, {
          type: TriggerType.TIMESTAMP,
          timestamp: action.at,
        });
      }
    } catch {
      /* 하나가 실패해도 나머지는 한다. 앱을 열 때·1분 갱신 때 다시 맞춘다 */
    }
  }
}

async function applyIos(
  live: StoredLive,
  fromBackground: boolean,
): Promise<void> {
  const nowSec = Math.floor(Date.now() / 1000);
  // 다른 지점·key 의 END 는 decideLive 에서 이미 걸렀다. 닫을 때는 그 지점 카드만 닫는다.
  if (isLiveStale(live, nowSec)) {
    await LiveActivity.end(live.pstore);
    return;
  }
  const state = toContentState(live, nowSec);
  if (!state) {
    await LiveActivity.end(live.pstore);
    return;
  }
  // 백그라운드에서는 새로 시작할 수 없다(서버 push-to-start 가 맡음). 있는 카드만 갱신한다.
  if (fromBackground || !live.pstore) {
    await LiveActivity.update(live.pstore, state);
    return;
  }
  await LiveActivity.start(live.pstore, state);
}

/**
 * live 값 하나를 반영한다. 반영 여부·우선순위는 decideLive(liveCard.ts) 주석 참고.
 * source: 서버 푸시 "push", 웹 GOSCA_LIVE_SYNC "web".
 */
export async function syncLive(
  raw: unknown,
  opts: { fromBackground?: boolean; source?: LiveSource } = {},
): Promise<void> {
  const live = parseLive(raw);
  if (!live) return;
  await liveSerial(async () => {
    try {
      // 로그아웃 뒤 서버가 보낸 앞 사용자의 값은 버린다(liveOwner.ts)
      const owner = await loadOwner();
      const gate = ownerAcceptLive(owner, opts.source ?? "push");
      if (gate.next.blocked !== owner.blocked) await saveOwner(gate.next);
      if (!gate.accept) return;
      const prev = await loadStored();
      const nowSec = Math.floor(Date.now() / 1000);
      const next = decideLive(prev, live, opts.source ?? "push", nowSec);
      if (!next) return;
      await saveStored(next);
      if (Platform.OS === "android") {
        await runAndroid(planAndroidLive(next, Date.now()));
      } else if (Platform.OS === "ios") {
        await applyIos(next, opts.fromBackground === true);
      }
    } catch (e) {
      console.warn("[gosca] live sync failed", e);
    }
  });
}

async function closeAllLiveNow(): Promise<void> {
  // 저장값은 지우지 않고 END 로 남긴다: 늦게 온 옛 푸시(퇴실 전 입실 등)가 순서 검사 없이 카드를 되살리지 않게
  const prev = await loadStored();
  // 출처·받은 시각은 남기지 않는다: 푸시 직후 웹 값을 잠깐 막는 규칙이 다음 주인의 웹 값에 걸리지 않게
  if (prev && prev.state !== "END") await saveStored(closedEnd(prev));
  if (Platform.OS === "android") {
    await notifee.cancelTriggerNotification(LIVE_CARD_ID);
    await notifee.cancelNotification(LIVE_CARD_ID);
  } else if (Platform.OS === "ios") {
    await LiveActivity.end();
  }
}

/**
 * 로그아웃(웹 GOSCA_LIVE_CLEAR): 앞 사용자의 카드·예약·라이브 액티비티를 모두 닫고 저장값을 지운다.
 * 다시 로그인할 때까지 푸시로 온 카드 값은 버린다. 다음 사용자의 카드는 웹 이용 현황·서버 푸시로 다시 뜬다.
 * (아이폰 서버 push-to-start 로 시작되는 카드는 앱이 막을 수 없다 → 서버가 로그아웃한 기기 토큰을 떼야 함)
 */
export async function clearAllLive(): Promise<void> {
  await liveSerial(async () => {
    try {
      await saveOwner(ownerOnLogout());
      await closeAllLiveNow();
    } catch (e) {
      console.warn("[gosca] live clear failed", e);
    }
  });
}

/** 로그인(웹 GOSCA_LIVE_OWNER {uid}): 앞 주인과 다르거나 로그아웃 상태였으면 카드를 닫는다. 닫았으면 true. */
/** 로그인 알림 처리. 앞 계정의 ACTIVITY 토큰을 버려야 하면 true(카드를 닫았거나 계정이 바뀜). */
export async function setLiveOwner(
  uid: unknown,
  opts: { keepCard?: boolean } = {},
): Promise<boolean> {
  return liveSerial(async () => {
    try {
      const { next, clear, changed } = ownerOnLogin(
        await loadOwner(),
        uid,
        opts.keepCard === true,
      );
      await saveOwner(next);
      if (clear) await closeAllLiveNow();
      return changed;
    } catch (e) {
      console.warn("[gosca] live owner failed", e);
      return false;
    }
  });
}

/** 푸시 data 에 live 가 있으면 반영 */
export async function syncLiveFromPush(
  data: Record<string, unknown> | undefined | null,
  opts: { fromBackground?: boolean } = {},
): Promise<void> {
  const raw = data?.live;
  if (raw == null || raw === "") return;
  await syncLive(raw, { ...opts, source: "push" });
}

/** 안드로이드: 저장된 카드를 지금 시각으로 다시 그린다(앱이 살아 있을 때 1분마다). */
export async function redrawLiveCard(): Promise<void> {
  if (Platform.OS !== "android") return;
  await liveSerial(async () => {
    try {
      const live = await loadStored();
      if (!live) return;
      await runAndroid(planAndroidLive(live, Date.now()));
    } catch {
      /* noop */
    }
  });
}

/**
 * 안드로이드: 예약해 둔 카드가 떴을 때(notifee DELIVERED) 다음 단계만 다시 예약한다.
 * 여기서 다시 그리면 DELIVERED 가 또 와서 되풀이되므로 그리지 않는다.
 */
export async function scheduleNextLiveStageFromStore(): Promise<void> {
  if (Platform.OS !== "android") return;
  await liveSerial(async () => {
    const live = await loadStored();
    if (!live || isLiveStale(live, Math.floor(Date.now() / 1000))) return;
    await runAndroid([
      { kind: "cancelTrigger" },
      ...planNextStage(live, Date.now()),
    ]);
  });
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
