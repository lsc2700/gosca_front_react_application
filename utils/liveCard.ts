import type { Notification } from "@notifee/react-native";

/**
 * 이용 현황 라이브 카드 계산 (기획 5장, 약속 8-2).
 * 서버 data.live / 웹 GOSCA_LIVE_SYNC 의 live JSON 을 받아
 * 안드로이드 진행 중 알림(notifee) 옵션과 아이폰 라이브 액티비티 상태를 만든다.
 *
 * 이 파일은 React Native 를 쓰지 않는다(node:test 로 시험). `import type` 만 쓴다.
 */

export type LiveState = "WAITING" | "IN_USE" | "END";

export type Live = {
  v?: number;
  state: LiveState;
  pstore?: string;
  /** 이용 대상 구분(좌석 = pdnum, 스터디룸 = "room:<id>"). 없을 수 있음 */
  key?: string;
  storeName?: string;
  seat?: string;
  passName?: string;
  /** epoch 초 */
  startAt?: number;
  /** epoch 초. WAITING=입실 마감, IN_USE=종료. 오늘 안에 안 끝나면 없음 */
  endAt?: number;
  todayStartAt?: number;
  /**
   * 웹 END 전용: 그 지점에서 지금 쓰는 이용 key 목록. 있으면 「이 목록에 없는 좌석 카드만 닫아라」는 뜻
   * (웹은 사용 중 좌석이 없을 때만 이 END 를 보낸다). 서버 푸시 END 에는 없다.
   */
  activeKeys?: string[];
  /** 기획 5-2 초안 키. WAITING 에 endAt 이 없으면 이 값을 마감으로 쓴다 */
  checkinDeadlineAt?: number;
  updatedAt?: number;
};

export const LIVE_CARD_ID = "gosca-live";
export const LIVE_CHANNEL_ID = "gosca_live";
export const LIVE_PRESS_TYPE = "LIVE_CARD";
export const PROGRESS_MAX = 1000;

export const GAUGE_BLUE = "#2563EB";
export const GAUGE_ORANGE = "#F59E0B";
export const GAUGE_RED = "#DC2626";

/** 끝난 뒤 END 를 못 받아도 이만큼 지나면 카드를 닫는다(초). */
export const STALE_AFTER_END_SEC = 30 * 60;
/** 종료 시각이 없는 카드(기간권·고정석 등)는 마지막으로 받은 때부터 이 시간 뒤 낡은 것으로 본다(END 유실 대비, 초). */
export const STALE_WITHOUT_END_SEC = 12 * 60 * 60;

const STATES: LiveState[] = ["WAITING", "IN_USE", "END"];

function toSec(value: unknown): number | undefined {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  if (!Number.isFinite(n) || n <= 0) return undefined;
  // 밀리초로 잘못 온 값도 받아 준다.
  return Math.floor(n > 1e12 ? n / 1000 : n);
}

function toText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== ""
    ? value.trim()
    : undefined;
}

/** live 값(JSON 문자열 또는 객체)을 읽는다. 모르는 state 면 null. */
export function parseLive(raw: unknown): Live | null {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== "object") return null;
  const src = obj as Record<string, unknown>;
  const state = String(src.state ?? "").toUpperCase() as LiveState;
  if (!STATES.includes(state)) return null;
  const live: Live = { state };
  const v = Number(src.v);
  if (Number.isFinite(v)) live.v = v;
  const pstore = toText(src.pstore);
  if (pstore) live.pstore = pstore;
  const key = toText(src.key) ?? (typeof src.key === "number" ? String(src.key) : undefined);
  if (key) live.key = key;
  const storeName = toText(src.storeName);
  if (storeName) live.storeName = storeName;
  const seat = toText(src.seat);
  if (seat) live.seat = seat;
  const passName = toText(src.passName);
  if (passName) live.passName = passName;
  const startAt = toSec(src.startAt);
  if (startAt) live.startAt = startAt;
  const endAt = toSec(src.endAt);
  if (endAt) live.endAt = endAt;
  const todayStartAt = toSec(src.todayStartAt);
  if (todayStartAt) live.todayStartAt = todayStartAt;
  if (Array.isArray(src.activeKeys)) {
    live.activeKeys = src.activeKeys
      .filter((k) => typeof k === "string" || typeof k === "number")
      .map((k) => String(k));
  }
  const deadline = toSec(src.checkinDeadlineAt);
  if (deadline) live.checkinDeadlineAt = deadline;
  if (state === "WAITING" && !live.endAt && deadline) live.endAt = deadline;
  const updatedAt = toSec(src.updatedAt);
  if (updatedAt) live.updatedAt = updatedAt;
  return live;
}

/**
 * 살아 있는 카드와 다른 대상의 「끝」인지. 다른 지점·다른 key(좌석·스터디룸)의 END 는 지금 카드를 닫지 않는다
 * (웹은 보고 있는 지점 기준으로 END 를 보내고, 서버는 끝난 그 이용에 대해서만 END 를 보낸다).
 */
export function isForeignEnd(prev: Live | null, next: Live): boolean {
  if (next.state !== "END" || !prev || prev.state === "END") return false;
  if (next.activeKeys) {
    // 웹 END: 같은 지점이고, 카드 key 가 지금 쓰는 목록에 없고, 스터디룸 카드가 아닐 때만 닫는다.
    const key = prev.key ?? "";
    const closes =
      prev.pstore === next.pstore &&
      !next.activeKeys.includes(key) &&
      !key.startsWith("room:");
    return !closes;
  }
  if (prev.pstore && next.pstore && prev.pstore !== next.pstore) return true;
  return !!prev.key && !!next.key && prev.key !== next.key;
}

/**
 * 늦게 도착한 옛 값으로 덮지 않는다. updatedAt 이 없으면 새 값으로 본다.
 * 다른 key 의 새 IN_USE/WAITING 은 막지 않는다(updatedAt 이 더 최근인 것 = 최근 이용이 카드를 차지).
 */
export function shouldApplyLive(prev: Live | null, next: Live): boolean {
  if (isForeignEnd(prev, next)) return false;
  if (!prev?.updatedAt || !next.updatedAt) return true;
  return next.updatedAt >= prev.updatedAt;
}

export type LiveSource = "push" | "web";
/** 저장해 두는 카드 값. END 도 지우지 않고 남겨, 늦게 온 옛 값이 카드를 되살리지 못하게 한다. */
export type StoredLive = Live & { source?: LiveSource; receivedAt?: number };

/**
 * 웹 값의 updatedAt(서버가 응답을 만든 시각)이 그 응답에 담긴 상태보다 늦을 수 있는 폭(초).
 * 이보다 더 오래된 END 푸시는 웹이 본 이용보다 앞선 옛 퇴실이다.
 */
export const WEB_RESPONSE_SLACK_SEC = 120;

/**
 * 웹 저장값 위에 온 END 푸시를 받을지. 시각을 모르면 받는다(퇴실을 놓치지 않게).
 * 지금 이용을 시작한 시각보다 앞서거나, 웹이 응답을 만든 시각보다 한참 앞선 END 는 늦게 온 옛 퇴실이라 받지 않는다.
 */
function acceptEndOverWeb(prev: StoredLive, next: Live): boolean {
  if (next.updatedAt == null) return true;
  if (prev.state !== "END") {
    const starts = [prev.startAt, prev.todayStartAt].filter((v): v is number => v != null);
    if (starts.length && next.updatedAt < Math.max(...starts)) return false;
  }
  if (prev.updatedAt != null && next.updatedAt < prev.updatedAt - WEB_RESPONSE_SLACK_SEC) return false;
  return true;
}

/** 서버 푸시를 받은 뒤 이 시간 안의 웹 값은 상태를 바꾸지 못한다(초). */
export const WEB_AFTER_PUSH_GRACE_SEC = 30;

/**
 * 들어온 live 를 반영할지 정하고, 저장할 값을 돌려준다(null = 무시).
 *
 * - 서버 푸시(source "push"): updatedAt 은 서버 사건 시각. 저장값(푸시·웹 모두)과 updatedAt 으로 순서를 가린다.
 *   웹 값의 updatedAt 은 서버가 /api/user/pass 응답을 만든 시각이라, 웹 저장값 위의 END 푸시는 그 차이(2분) 안이면 받고,
 *   지금 이용 시작보다 앞선 END 는 받지 않는다.
 *   둘 중 하나라도 시각이 없으면 새 값으로 본다.
 * - 웹(GOSCA_LIVE_SYNC): updatedAt 이 응답을 만든 시각(사건 시각 아님)이라 서버 푸시와 비교하지 않는다. 웹 값은 /api/user/pass 를
 *   받은 그때의 서버 상태라 대개 맞지만, 그 요청이 서버 사건(입실·퇴실) 직전에 나간 응답일 수 있다.
 *   그래서 푸시를 받은 지 30초 안에는 웹 값이 상태(state·key)를 바꾸지 못하게 한다
 *   (특히 퇴실 END 뒤 IN_USE 로 되살리기). 같은 상태의 갱신(연장으로 endAt 변경 등)은 받는다.
 * - 다른 지점·다른 key 의 END 는 언제나 무시한다(isForeignEnd).
 */
export function decideLive(
  prev: StoredLive | null,
  next: Live,
  source: LiveSource,
  nowSec: number,
): StoredLive | null {
  if (isForeignEnd(prev, next)) return null;
  if (source === "push") {
    // 웹 값의 updatedAt 은 서버가 응답을 만든 시각이라 사건 시각인 푸시보다 조금 늦을 수 있다.
    // → 웹 저장값 위의 END 푸시는 그 폭(WEB_RESPONSE_SLACK_SEC) 안이면 받는다(퇴실을 놓치지 않게).
    //   지금 이용 시작보다 앞선 END 처럼 늦게 온 옛 퇴실은 받지 않는다(acceptEndOverWeb).
    //   그 밖에는 웹 저장값과도 순서를 가린다(퇴실 뒤 늦게 온 옛 푸시가 카드를 되살리지 않게, 2026-12-19).
    if (prev?.source === "web" && next.state === "END") {
      if (!acceptEndOverWeb(prev, next)) return null;
    } else if (prev?.source === "web" && prev.state !== "END" && prev.state !== next.state) {
      // 웹 응답 시각은 사건 시각보다 조금 늦을 수 있다 → 그 폭 안의 상태 변경 푸시(입실 등)는 받는다.
      // 같은 상태의 갱신은 순서대로만 받는다(연장 전 옛 종료 시각이 웹 값을 덮지 않게).
      if (
        prev.updatedAt != null &&
        next.updatedAt != null &&
        next.updatedAt < prev.updatedAt - WEB_RESPONSE_SLACK_SEC
      ) {
        return null;
      }
    } else if (!shouldApplyLive(prev, next)) {
      return null;
    }
    // 웹 END 는 서버 시각을 몰라 직전 값의 시각을 이었다 → 같은 시각의 푸시는 그 옛 사건이므로 받지 않는다.
    if (
      prev?.source === "web" &&
      prev.state === "END" &&
      prev.updatedAt != null &&
      next.updatedAt != null &&
      next.updatedAt <= prev.updatedAt
    ) {
      return null;
    }
  } else if (
    prev?.source === "push" &&
    prev.receivedAt != null &&
    nowSec - prev.receivedAt < WEB_AFTER_PUSH_GRACE_SEC &&
    (prev.state !== next.state || (!!prev.key && !!next.key && prev.key !== next.key))
  ) {
    return null;
  }
  if (next.state === "END") {
    const ended: StoredLive = { state: "END", source, receivedAt: nowSec };
    const pstore = next.pstore ?? prev?.pstore;
    const key = next.key ?? prev?.key;
    if (pstore) ended.pstore = pstore;
    if (key) ended.key = key;
    const updatedAt = next.updatedAt ?? prev?.updatedAt;
    if (updatedAt) ended.updatedAt = updatedAt;
    return ended;
  }
  return { ...next, source, receivedAt: nowSec };
}

/** 로그아웃·주인 바뀜으로 닫을 때 남길 END(순서 검사용 지점·key·시각만, 출처·받은 시각은 남기지 않음) */
export function closedEnd(prev: StoredLive): StoredLive {
  const ended: StoredLive = { state: "END" };
  if (prev.pstore) ended.pstore = prev.pstore;
  if (prev.key) ended.key = prev.key;
  // 마지막 상태와 같은 시각의 푸시 사본(늦게 온 중복)도 거절하도록 1초 뒤로 둔다(순서 검사는 시각이 같거나 늦으면 받음)
  if (prev.updatedAt) ended.updatedAt = prev.updatedAt + 1;
  return ended;
}

/** 남은 비율 0~1. endAt 이 없으면 null(게이지 없음). */
export function remainingRatio(live: Live, nowSec: number): number | null {
  if (!live.endAt) return null;
  const start = live.startAt ?? live.updatedAt;
  if (!start || live.endAt <= start) return nowSec < live.endAt ? 1 : 0;
  const ratio = (live.endAt - nowSec) / (live.endAt - start);
  return Math.min(1, Math.max(0, ratio));
}

/** 30% 초과 파랑, 10~30% 주황, 10% 미만 빨강 */
export function gaugeColor(ratio: number | null): string {
  if (ratio == null || ratio > 0.3) return GAUGE_BLUE;
  if (ratio >= 0.1) return GAUGE_ORANGE;
  return GAUGE_RED;
}

/** 다음에 다시 그려야 하는 시각(색이 바뀌는 30%·10% 지점, 끝). 없으면 null. */
export function nextStageAt(live: Live, nowSec: number): number | null {
  if (live.state === "END" || !live.endAt) return null;
  const start = live.startAt ?? live.updatedAt;
  const points: number[] = [live.endAt];
  if (start && live.endAt > start) {
    const dur = live.endAt - start;
    points.push(Math.ceil(start + dur * 0.7), Math.ceil(start + dur * 0.9));
  }
  const future = points.filter((p) => p > nowSec).sort((a, b) => a - b);
  return future[0] ?? null;
}

/** END 거나, 끝난 지 30분이 지난 카드 */
export function isLiveStale(live: Live & { receivedAt?: number }, nowSec: number): boolean {
  if (live.state === "END") return true;
  if (live.endAt) return nowSec > live.endAt + STALE_AFTER_END_SEC;
  const seen = noEndSeenAt(live);
  return seen != null && nowSec > seen + STALE_WITHOUT_END_SEC;
}

/** 종료 시각 없는 카드의 기준 시각: 기기가 받은 때, 없으면 서버 갱신 시각. */
function noEndSeenAt(live: Live & { receivedAt?: number }): number | undefined {
  return live.receivedAt ?? live.updatedAt;
}

/** 3시간 20분 / 45분 */
export function formatDuration(totalSec: number): string {
  const min = Math.max(0, Math.floor(totalSec / 60));
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h <= 0) return `${m}분`;
  return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
}

/** 3:20 (시:분) */
export function formatHm(totalSec: number): string {
  const min = Math.max(0, Math.ceil(totalSec / 60));
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h}:${String(m).padStart(2, "0")}`;
}

/** 기기 시간대 기준 22:00 */
export function formatClock(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export type LiveTexts = { title: string; body: string; subtitle?: string };

export function liveTexts(live: Live, nowSec: number): LiveTexts {
  const seat = live.seat ?? "좌석";
  const subtitle = live.storeName;
  const sinceToday = live.todayStartAt ?? live.startAt;
  const todayPart =
    sinceToday && nowSec > sinceToday
      ? `오늘 ${formatDuration(nowSec - sinceToday)}째`
      : undefined;

  if (live.state === "WAITING") {
    if (live.endAt && nowSec >= live.endAt) {
      return {
        title: `${seat} · 입실 대기`,
        body: "입실 마감 시간이 지났어요",
        subtitle,
      };
    }
    const left = live.endAt ? Math.ceil((live.endAt - nowSec) / 60) : null;
    return {
      title: `${seat} · 입실 대기`,
      body: `${left != null ? `${left}분 남음 · ` : ""}키오스크에서 입실하지 않으면 자동 퇴실돼요`,
      subtitle,
    };
  }

  if (live.endAt) {
    if (nowSec >= live.endAt) {
      return { title: `${seat} · 이용 중`, body: "이용 시간이 끝났어요", subtitle };
    }
    const parts = [`남은 시간 ${formatHm(live.endAt - nowSec)}`];
    if (todayPart) parts.push(todayPart);
    parts.push(`${formatClock(live.endAt)} 종료`);
    return { title: `${seat} · 이용 중`, body: parts.join(" · "), subtitle };
  }

  const parts = [todayPart ? `${todayPart} 이용 중` : "이용 중"];
  if (live.passName) parts.push(live.passName);
  return { title: `${seat} · 이용 중`, body: parts.join(" · "), subtitle };
}

/**
 * 안드로이드 진행 중 알림 옵션. END 면 null(카드 닫기).
 * - 게이지: progress {max:1000, current=남은 비율}
 * - 시계: endAt 이 있으면 거꾸로(마감·종료까지), 없으면 오늘 첫 입실(없으면 시작)부터 경과
 */
export function buildLiveCardNotification(
  live: Live & { receivedAt?: number },
  nowMs: number,
): Notification | null {
  if (live.state === "END") return null;
  const nowSec = Math.floor(nowMs / 1000);
  const texts = liveTexts(live, nowSec);
  const ratio = remainingRatio(live, nowSec);
  const color = gaugeColor(ratio);
  const ended = !!live.endAt && nowSec >= live.endAt;
  const elapsedFrom = live.todayStartAt ?? live.startAt;

  const android: NonNullable<Notification["android"]> = {
    channelId: LIVE_CHANNEL_ID,
    smallIcon: "ic_launcher",
    color,
    ongoing: true,
    autoCancel: false,
    onlyAlertOnce: true,
    pressAction: { id: "default", launchActivity: "default" },
  };
  if (ratio != null) {
    android.progress = {
      max: PROGRESS_MAX,
      current: Math.round(ratio * PROGRESS_MAX),
    };
  }
  if (live.endAt) {
    // END 를 못 받아도 끝난 지 30분 뒤에는 기기가 카드를 지운다.
    const left = (live.endAt + STALE_AFTER_END_SEC) * 1000 - nowMs;
    if (left > 0) android.timeoutAfter = left;
  } else {
    // 종료 시각이 없어도 END 를 못 받으면 12시간 뒤 기기가 지운다(앱이 꺼져 있어도).
    const seen = noEndSeenAt(live);
    const left = seen != null ? (seen + STALE_WITHOUT_END_SEC) * 1000 - nowMs : 0;
    if (left > 0) android.timeoutAfter = left;
  }
  if (live.endAt && !ended) {
    android.showChronometer = true;
    android.chronometerDirection = "down";
    android.timestamp = live.endAt * 1000;
    android.showTimestamp = true;
  } else if (!live.endAt && elapsedFrom) {
    android.showChronometer = true;
    android.chronometerDirection = "up";
    android.timestamp = elapsedFrom * 1000;
    android.showTimestamp = true;
  }

  const notification: Notification = {
    id: LIVE_CARD_ID,
    title: texts.title,
    body: texts.body,
    // messageId: 그릴 때마다 바뀌는 값. 누름 중복 거름이 다음 누름을 막지 않게 한다.
    data: { type: LIVE_PRESS_TYPE, pstore: live.pstore ?? "", messageId: `live-${nowMs}` },
    android,
  };
  if (texts.subtitle) notification.subtitle = texts.subtitle;
  return notification;
}

export type AndroidLiveAction =
  | { kind: "cancelTrigger" }
  | { kind: "cancel" }
  | { kind: "display"; notification: Notification }
  | { kind: "schedule"; notification: Notification; at: number };

/**
 * 안드로이드 카드에 할 일. 언제나 옛 예약(다음 단계 다시 그리기)을 먼저 지운다
 * → 대기(WAITING)에서 종료 시각 없는 이용 중으로 바뀌거나 카드를 닫을 때 옛 예약이 카드를 되살리지 않는다.
 */
export function planAndroidLive(
  live: (Live & { receivedAt?: number }) | null,
  nowMs: number,
): AndroidLiveAction[] {
  const actions: AndroidLiveAction[] = [{ kind: "cancelTrigger" }];
  const nowSec = Math.floor(nowMs / 1000);
  const notification =
    live && !isLiveStale(live, nowSec) ? buildLiveCardNotification(live, nowMs) : null;
  if (!live || !notification) {
    actions.push({ kind: "cancel" });
    return actions;
  }
  actions.push({ kind: "display", notification });
  actions.push(...planNextStage(live, nowMs));
  return actions;
}

/** 다음 단계(30%·10% 지점, 끝) 예약. 시각은 ms */
export function planNextStage(live: Live, nowMs: number): AndroidLiveAction[] {
  const at = nextStageAt(live, Math.floor(nowMs / 1000));
  if (!at) return [];
  const fireMs = at * 1000 + 1000;
  const notification = buildLiveCardNotification(live, fireMs);
  return notification ? [{ kind: "schedule", notification, at: fireMs }] : [];
}
