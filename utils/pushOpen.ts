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

/** sentAt: 처음 웹에 보낸 시각. 다시 보내도 바꾸지 않아 60초 창이 늘어나지 않는다. */
/** early: 페이지를 읽는 중(onLoadStart 뒤, onLoadEnd 전)에 보낸 것. 로드가 끝나면 한 번 더 보낸다. */
type Sent = { data: PushData; sentAt: number; early?: boolean };
/** firstSentAt: 이미 한 번 보냈다가 페이지가 바뀌어 다시 들고 있는 것이면 처음 보낸 시각. */
type Held = { data: PushData; firstSentAt?: number };

export class PushOpenQueue {
  private seen = new Map<string, number>();
  private waiting: Held[] = [];
  private unacked: Sent[] = [];
  private loaded = false;
  private acked = false;
  /**
   * 지금 페이지의 로드가 끝났는지(onLoadEnd). 끝나기 전에 온 READY 는 앞 페이지가 늦게 보낸 것일 수 있어
   * 그동안 보낸 것은 early 로 두었다가 로드가 끝나면 한 번 더 보낸다.
   */
  private loadEnded = false;
  /** onLoadStart 뒤 READY 를 받았는지. 받았으면 그 뒤 보낸 것은 다음 페이지로 다시 넘기지 않는다(되풀이 방지). */
  private readyWhileLoading = false;
  /** 로드가 끝날 때 받음으로 확정한 것. 그 페이지가 뒤늦게 보내는 READY 에 한 번 더 보낸다(늦은 READY 대비). */
  private lastChance: Sent[] = [];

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
      this.waiting.push({ data });
      if (this.waiting.length > MAX_HELD) this.waiting.shift();
    }
    return true;
  }

  /**
   * 웹뷰가 새 페이지를 읽기 시작했다(onLoadStart).
   * 준비 신호(GOSCA_WEB_READY)를 못 받은 채 넘어가면 보낸 것이 처리됐는지 모르므로,
   * 최근(60초 안) 보낸 것을 다시 들고 있다가 새 페이지에 보낸다(중복은 웹이 messageId 로 거름).
   * 준비 신호를 받은 페이지에서 보낸 것은 다시 넘기지 않는다(다음 페이지에서 같은 화면으로 되돌아가지 않게).
   */
  webUnloaded(): void {
    const now = this.now();
    const back =
      this.acked || this.readyWhileLoading
        ? []
        : this.unacked
            .filter((item) => now - item.sentAt <= RESEND_WINDOW_MS)
            .map((item): Held => ({ data: item.data, firstSentAt: item.sentAt }));
    this.loaded = false;
    this.loadEnded = false;
    this.acked = false;
    this.readyWhileLoading = false;
    this.unacked = [];
    this.lastChance = [];
    if (back.length > 0) {
      this.waiting = [...back, ...this.waiting].slice(-MAX_HELD);
    }
  }

  /** 웹뷰 로드가 끝났다(onLoadEnd). 읽는 중에 보낸 것을 한 번 더, 들고 있던 것을 보낸다. */
  webLoaded(): void {
    this.loaded = true;
    this.loadEnded = true;
    const now = this.now();
    const early = this.unacked.filter(
      (item) => item.early && now - item.sentAt <= RESEND_WINDOW_MS,
    );
    for (const item of this.unacked) item.early = false;
    for (const item of early) this.send(item.data);
    if (this.readyWhileLoading) {
      // 읽는 중 READY 를 받았고 다 뜬 페이지에 다시 보냈다 → 받은 것으로 본다.
      // 그 READY 가 앞 페이지 것이었으면 새 페이지가 아직 안 들을 수 있으니, 새 페이지의 READY 에 한 번 더 보낸다.
      this.readyWhileLoading = false;
      this.acked = true;
      this.lastChance = early;
      this.unacked = [];
    }
    this.flushWaiting();
  }

  /** 웹이 `GOSCA_WEB_READY` 를 보냈다. 그 전에 보낸 것을 한 번 더 보낸다. */
  webReady(): void {
    const now = this.now();
    if (!this.loadEnded) {
      // onLoadStart 뒤 onLoadEnd 전에 온 READY: 앞 페이지가 늦게 보낸 것일 수 있다.
      // 보내되 early 로 두어 로드가 끝나면 한 번 더 보낸다. 안드로이드 화면 안 이동처럼
      // onLoadEnd 가 안 오는 경우에도 이것으로 대기열이 풀린다.
      this.loaded = true;
      this.readyWhileLoading = true;
      this.flushWaiting();
      return;
    }
    this.loaded = true;
    this.acked = true;
    const resend = [...this.lastChance, ...this.unacked].filter(
      (item) => now - item.sentAt <= RESEND_WINDOW_MS,
    );
    this.unacked = [];
    this.lastChance = [];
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
    for (const item of items) {
      // 처음 보낸 지 60초가 지난 것은 더 다시 보내지 않는다(READY 를 안 보내는 화면에서 이동마다 끌려가지 않게).
      if (item.firstSentAt !== undefined && now - item.firstSentAt > RESEND_WINDOW_MS) continue;
      this.deliver(item.data, item.firstSentAt ?? now);
    }
  }

  private deliver(data: PushData, sentAt: number): void {
    this.send(data);
    if (!this.acked) {
      // 로드가 끝나기 전에 보낸 것은 읽는 중인 페이지에서 사라질 수 있어 로드가 끝나면 한 번 더 보낸다.
      this.unacked.push(this.loadEnded ? { data, sentAt } : { data, sentAt, early: true });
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
