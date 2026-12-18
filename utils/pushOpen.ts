/**
 * 푸시 누름 → 웹 `GOSCA_PUSH_OPEN` 이벤트 (기획: 앱푸시_이동과_이용현황_라이브카드_기획.md 4-1, 8-4).
 *
 * - 누름은 여러 곳(RNFB opened/initial, notifee foreground/background/initial, expo-notifications)에서 들어온다.
 *   모두 `PushOpenQueue.push` 하나로 모으고, 같은 누름이 두 번 오면 한 번만 넘긴다.
 * - 웹이 아직 안 떴으면 들고 있다가 `onLoadEnd` 뒤에 보낸다.
 * - 웹이 `GOSCA_WEB_READY` 를 보내면, 그 전에 보낸 것(웹이 리스너를 붙이기 전이라 놓쳤을 수 있음)을 한 번 더 보낸다.
 *   중복은 웹이 detail.messageId 로 거른다.
 *
 * 이 파일은 React Native 를 쓰지 않는다(node:test 로 시험).
 */

export type PushData = Record<string, string>;

export const PUSH_OPEN_EVENT = "GOSCA_PUSH_OPEN";

/** 운영체제·FCM 이 붙이는 키. 웹 detail 에는 넘기지 않는다. */
const DROP_KEYS = new Set(["aps", "fcm_options", "from", "collapse_key"]);

function isDropKey(key: string): boolean {
  return (
    DROP_KEYS.has(key) || key.startsWith("google.") || key.startsWith("gcm.")
  );
}

/**
 * 누른 푸시의 data 를 문자열 맵으로 고른다. messageId 가 있으면 detail.messageId 로 넣는다(웹 중복 거름용).
 * 아무 값도 없으면 null.
 */
export function normalizePushData(
  raw: unknown,
  messageId?: string | null,
): PushData | null {
  if (!raw || typeof raw !== "object") return null;
  const src = raw as Record<string, unknown>;
  const out: PushData = {};
  for (const [key, value] of Object.entries(src)) {
    if (value == null || isDropKey(key)) continue;
    if (typeof value === "string") {
      out[key] = value;
    } else if (typeof value === "number" || typeof value === "boolean") {
      out[key] = String(value);
    } else {
      try {
        out[key] = JSON.stringify(value);
      } catch {
        /* 못 바꾸는 값은 버린다 */
      }
    }
  }
  const idCandidates = [
    messageId,
    out.messageId,
    src["gcm.message_id"],
    src["google.message_id"],
  ];
  for (const id of idCandidates) {
    if (typeof id === "string" && id.length > 0) {
      out.messageId = id;
      break;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** 같은 누름인지 가리는 키. messageId 가 없으면 내용으로 본다. */
export function pushOpenKey(data: PushData): string {
  if (data.messageId) return `id:${data.messageId}`;
  return [
    "c",
    data.type ?? "",
    data.roomId ?? "",
    data.pstore ?? "",
    data.title ?? "",
    data.body ?? "",
  ].join("|");
}

/** messageId 가 같은 누름은 10분 안에 한 번만. */
export const ID_DEDUPE_MS = 10 * 60_000;
/** messageId 가 없는 누름(라이브 카드 등)은 여러 곳에서 동시에 들어온 것만 거른다. */
export const CONTENT_DEDUPE_MS = 3_000;
/** 웹 준비 신호 전에 보낸 것은 이 시간 안의 것만 다시 보낸다. */
export const RESEND_WINDOW_MS = 60_000;
const MAX_HELD = 10;

type Sent = { data: PushData; sentAt: number };

/**
 * 웹뷰 onLoadStart 가 진짜 페이지 읽기 시작인지 가린다.
 * 안드로이드 react-native-webview 는 화면 안 주소 변경(history.pushState, SPA 이동)에도 onLoadStart 를 보내는데
 * 그 뒤 onLoadEnd 는 오지 않는다. 이때 진행률이 100 이라 loading:false 로 온다.
 * 이것을 「페이지가 내려감」으로 치면 대기열이 영영 보내지 않는다(2026-12-18 에뮬레이터에서 확인: 푸시를 눌러도 웹에 안 감).
 * 아이폰은 진짜 이동에서도 loading:false 가 올 수 있어(이미 읽힌 페이지에서 이동) 거르지 않는다.
 * 진행률로 못 거른 경우(광고 iframe 을 읽는 중의 SPA 이동)는 isPageLoadDone 으로 스스로 푼다.
 */
export function isPageLoadStart(
  nativeEvent: { loading?: boolean } | null | undefined,
  platform: string,
): boolean {
  return !(platform === "android" && nativeEvent?.loading === false);
}

/** 멈춘 대기열을 onLoadEnd 없이도 풀어 줄 때: 페이지 읽기 중으로 멈춰 있고 진행률이 끝에 닿았다. */
export function isPageLoadDone(waitingForLoad: boolean, progress: number | undefined): boolean {
  return waitingForLoad && typeof progress === "number" && progress >= 1;
}

export class PushOpenQueue {
  private seen = new Map<string, number>();
  private waiting: PushData[] = [];
  private unacked: Sent[] = [];
  private loaded = false;
  private acked = false;

  private readonly send: (data: PushData) => void;
  private readonly now: () => number;

  constructor(send: (data: PushData) => void, now: () => number = Date.now) {
    this.send = send;
    this.now = now;
  }

  /** 누름 하나를 받는다. 중복이면 false. */
  push(data: PushData | null | undefined): boolean {
    if (!data) return false;
    const now = this.now();
    this.prune(now);
    const key = pushOpenKey(data);
    const prev = this.seen.get(key);
    const ttl = data.messageId ? ID_DEDUPE_MS : CONTENT_DEDUPE_MS;
    if (prev !== undefined && now - prev < ttl) return false;
    this.seen.set(key, now);
    if (this.loaded) {
      this.deliver(data, now);
    } else {
      this.waiting.push(data);
      if (this.waiting.length > MAX_HELD) this.waiting.shift();
    }
    return true;
  }

  /**
   * 웹뷰가 새 페이지를 읽기 시작했다(onLoadStart).
   * 준비 신호(GOSCA_WEB_READY)를 못 받은 채 넘어가면 보낸 것이 처리됐는지 모르므로,
   * 최근(60초 안) 보낸 것을 다시 들고 있다가 새 페이지에 보낸다(중복은 웹이 messageId 로 거름).
   */
  webUnloaded(): void {
    const now = this.now();
    const back = this.acked
      ? []
      : this.unacked
          .filter((item) => now - item.sentAt <= RESEND_WINDOW_MS)
          .map((item) => item.data);
    this.loaded = false;
    this.acked = false;
    this.unacked = [];
    if (back.length > 0) {
      this.waiting = [...back, ...this.waiting].slice(-MAX_HELD);
    }
  }

  /** 웹뷰 로드가 끝났다(onLoadEnd). 들고 있던 것을 보낸다. */
  webLoaded(): void {
    this.loaded = true;
    this.flushWaiting();
  }

  /** 웹이 `GOSCA_WEB_READY` 를 보냈다. 그 전에 보낸 것을 한 번 더 보낸다. */
  webReady(): void {
    const now = this.now();
    this.loaded = true;
    this.acked = true;
    const resend = this.unacked.filter(
      (item) => now - item.sentAt <= RESEND_WINDOW_MS,
    );
    this.unacked = [];
    for (const item of resend) this.send(item.data);
    this.flushWaiting();
  }

  /** 시험용: 아직 못 보낸 개수 */
  get waitingCount(): number {
    return this.waiting.length;
  }

  private flushWaiting(): void {
    const items = this.waiting;
    this.waiting = [];
    const now = this.now();
    for (const data of items) this.deliver(data, now);
  }

  private deliver(data: PushData, now: number): void {
    this.send(data);
    if (!this.acked) {
      this.unacked.push({ data, sentAt: now });
      if (this.unacked.length > MAX_HELD) this.unacked.shift();
    }
  }

  private prune(now: number): void {
    for (const [key, at] of this.seen) {
      if (now - at >= ID_DEDUPE_MS) this.seen.delete(key);
    }
  }
}

/**
 * 웹에 넣을 스크립트. detail 은 문자열로 한 번 더 감싸 JSON.parse 한다(특수문자 안전).
 * legacyScript: 쪽지 type 일 때 옛 웹 호환 이벤트(GOSCA_OPEN_INBOX_NOTES / GOSCA_OPEN_ADMIN_INBOX) 스크립트.
 */
export function buildPushOpenScript(data: PushData, legacyScript = ""): string {
  const encoded = JSON.stringify(JSON.stringify(data));
  const main = `(function(){try{var d=JSON.parse(${encoded});window.dispatchEvent(new CustomEvent('${PUSH_OPEN_EVENT}',{detail:d}));}catch(e){}})();`;
  return `${main}${legacyScript}true;`;
}

/** 서버 약속 8-1: silent="1" 이면 보이는 알림을 만들지 않는다. */
export function isSilentPush(data?: Record<string, unknown> | null): boolean {
  return String(data?.silent ?? "") === "1";
}

/** 백그라운드에서 저장한 누름은 이 시간이 지나면 버린다(오래된 누름으로 화면이 갑자기 바뀌지 않게). */
export const PENDING_MAX_AGE_MS = 2 * 60_000;

export type PendingPushOpen = { data: PushData; at: number };

/** 저장된 누름 목록에서 2분 안의 것만 고른다. 시각 없는 옛 형식은 버린다. */
export function freshPendingPushOpens(
  raw: string | null | undefined,
  now: number,
): PendingPushOpen[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    return list.filter(
      (item): item is PendingPushOpen =>
        !!item &&
        typeof item === "object" &&
        typeof (item as PendingPushOpen).at === "number" &&
        !!(item as PendingPushOpen).data &&
        typeof (item as PendingPushOpen).data === "object" &&
        now - (item as PendingPushOpen).at >= 0 &&
        now - (item as PendingPushOpen).at <= PENDING_MAX_AGE_MS,
    );
  } catch {
    return [];
  }
}

/** expo-notifications 응답의 trigger 가 원격 푸시인지(type "push"). 로컬 알림은 false. */
export function isRemotePushTrigger(
  trigger: { type?: string } | null | undefined,
): boolean {
  return !!trigger && trigger.type === "push";
}
