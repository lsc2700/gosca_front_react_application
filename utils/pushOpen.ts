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
/** 웹 → 앱: 그 누름을 받았다 `{type, key}` */
export const PUSH_OPEN_ACK = "GOSCA_PUSH_OPEN_ACK";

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
  // 웹이 받음 확인으로 돌려주므로 짧게 둔다(웹은 512자 넘는 열쇠를 버린다)
  if (data.messageId) return `id:${data.messageId.slice(0, 200)}`;
  return `c:${fnv1a(
    [
      data.type ?? "",
      data.roomId ?? "",
      data.pstore ?? "",
      data.title ?? "",
      data.body ?? "",
    ].join("|"),
  )}`;
}

/** 내용 열쇠용 짧은 해시(FNV-1a 32비트 두 번, 16진수 16자) */
function fnv1a(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

/**
 * 푸시 누름 받음 확인·준비 신호를 받을 웹인지(최상위 문서 주소 기준).
 * 설정 웹 주소와 같은 출처, 고스카 웹(*.gosca.co.kr, *.gosca-1.co.kr), 로컬 개발만 받는다 → 바깥 링크로 연 다른 사이트가
 * 신호를 흉내 내 최근 누름 내용을 다시 받아 가지 못하게 한다. 같은 문서 안 iframe 은 가리지 못한다(주소가 최상위 문서 것).
 */
export function isSameWebOrigin(messageUrl: string | undefined, webUrl: string): boolean {
  const origin = (href: string | undefined) =>
    (href ?? "").match(/^(https?:\/\/[^/?#]+)/i)?.[1]?.toLowerCase() ?? "";
  const a = origin(messageUrl);
  if (!a) return false;
  if (a === origin(webUrl)) return true;
  return /^https:\/\/([a-z0-9-]+\.)*gosca(-1)?\.co\.kr$/.test(a) || /^http:\/\/localhost(:\d+)?$/.test(a);
}

/** messageId 가 같은 누름은 10분 안에 한 번만. */
export const ID_DEDUPE_MS = 10 * 60_000;
/** messageId 가 없는 누름(라이브 카드 등)은 여러 곳에서 동시에 들어온 것만 거른다. */
export const CONTENT_DEDUPE_MS = 3_000;
/** 웹이 받았다고 답하지 않은 누름은 이 시간 안의 것만 새 페이지에 다시 보낸다. */
export const RESEND_WINDOW_MS = 60_000;
const MAX_HELD = 10;

type Sent = { data: PushData; key: string; sentAt: number; seenReady: boolean };
/** 받았다는 답이 없는 누름이라도 이보다 오래되면 다시 보내지 않는다(늦게 화면이 갑자기 바뀌지 않게). */
export const STALE_MS = 5 * 60_000;

/**
 * 누름을 웹에 넘기는 대기열.
 * - 첫 페이지가 다 읽히기 전(onLoadEnd 전) 누름만 들고 있다. 그 뒤로는 바로 보낸다.
 *   onLoadStart 로 페이지가 내려갔는지 가리지 않는다: 안드로이드는 화면 안 주소 변경에도 onLoadStart 를 보내고
 *   onLoadEnd 는 안 보내 대기열이 멈췄다(2026-12-18 에뮬레이터 확인).
 * - 보낸 누름은 웹이 그 화면으로 옮긴 뒤 받았다고 답(GOSCA_PUSH_OPEN_ACK)할 때까지 들고 있다가,
 *   새 페이지가 준비(GOSCA_WEB_READY)되면 다시 보낸다. 준비 신호를 아직 거치지 않은 누름은 늦게 와도(5분 안) 한 번 더,
 *   거친 누름은 60초 안의 것만.
 * - 받음 확인을 모르는 옛 웹(준비 신호에 pushAck 없음)은 준비 신호 = 그 전에 보낸 것은 받음으로 본다.
 *   이 앱은 웹(pushAck, 2026-12-18 배포)보다 늦게 나가므로 운영에서는 이 경로를 타지 않는다(출시 순서: 웹 먼저).
 */
export class PushOpenQueue {
  private seen = new Map<string, number>();
  private waiting: PushData[] = [];
  private unacked: Sent[] = [];
  private loaded = false;
  /** 웹이 받음 확인을 보내는 동안만 보낸 것을 들고 있는다 */
  private trackAcks = true;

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

  /** 웹뷰 로드가 끝났다(onLoadEnd). 들고 있던 것을 보낸다. */
  webLoaded(): void {
    this.loaded = true;
    this.flushWaiting();
  }

  /**
   * 새 페이지가 `GOSCA_WEB_READY` 를 보냈다. 받았다는 답이 없는 누름을 다시 보낸다.
   * supportsAck: 그 웹이 받음 확인을 보내는지(준비 신호의 pushAck).
   */
  webReady(supportsAck: boolean): void {
    const now = this.now();
    this.loaded = true;
    const again = this.unacked.filter(
      (item) =>
        now - item.sentAt <= STALE_MS &&
        (!item.seenReady || now - item.sentAt <= RESEND_WINDOW_MS),
    );
    for (const item of again) this.send(item.data);
    this.trackAcks = supportsAck;
    this.unacked = supportsAck ? again.map((item) => ({ ...item, seenReady: true })) : [];
    this.flushWaiting();
  }

  /** 웹이 그 누름을 받았다(`GOSCA_PUSH_OPEN_ACK`, key = pushOpenKey). 다시 보내지 않는다. */
  ack(key: string): void {
    this.unacked = this.unacked.filter((item) => item.key !== key);
  }

  /** 시험용: 아직 못 보낸 개수 */
  get waitingCount(): number {
    return this.waiting.length;
  }

  /** 시험용: 웹이 받았다고 답하지 않은 개수 */
  get unackedCount(): number {
    return this.unacked.length;
  }

  private flushWaiting(): void {
    const items = this.waiting;
    this.waiting = [];
    const now = this.now();
    for (const data of items) this.deliver(data, now);
  }

  private deliver(data: PushData, now: number): void {
    this.send(data);
    if (!this.trackAcks) return;
    this.unacked.push({ data, key: pushOpenKey(data), sentAt: now, seenReady: false });
    if (this.unacked.length > MAX_HELD) this.unacked.shift();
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
  // pushOpenKey: 웹이 받았다고 답할 때 그대로 돌려준다(GOSCA_PUSH_OPEN_ACK)
  const encoded = JSON.stringify(JSON.stringify({ ...data, pushOpenKey: pushOpenKey(data) }));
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
