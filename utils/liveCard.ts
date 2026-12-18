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
  storeName?: string;
  seat?: string;
  passName?: string;
  /** epoch 초 */
  startAt?: number;
  /** epoch 초. WAITING=입실 마감, IN_USE=종료. 오늘 안에 안 끝나면 없음 */
  endAt?: number;
  todayStartAt?: number;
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
  const deadline = toSec(src.checkinDeadlineAt);
  if (deadline) live.checkinDeadlineAt = deadline;
  if (state === "WAITING" && !live.endAt && deadline) live.endAt = deadline;
  const updatedAt = toSec(src.updatedAt);
  if (updatedAt) live.updatedAt = updatedAt;
  return live;
}

/** 늦게 도착한 옛 값으로 덮지 않는다. updatedAt 이 없으면 새 값으로 본다. */
export function shouldApplyLive(prev: Live | null, next: Live): boolean {
  // 다른 지점의 「끝」은 지금 카드를 닫지 않는다(웹은 보고 있는 지점 기준으로 END 를 보낸다).
  if (next.state === "END" && prev && prev.state !== "END" && prev.pstore && next.pstore && prev.pstore !== next.pstore) {
    return false;
  }
  if (!prev?.updatedAt || !next.updatedAt) return true;
  return next.updatedAt >= prev.updatedAt;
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
export function isLiveStale(live: Live, nowSec: number): boolean {
  if (live.state === "END") return true;
  return !!live.endAt && nowSec > live.endAt + STALE_AFTER_END_SEC;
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
  live: Live,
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
    data: { type: LIVE_PRESS_TYPE, pstore: live.pstore ?? "" },
    android,
  };
  if (texts.subtitle) notification.subtitle = texts.subtitle;
  return notification;
}
