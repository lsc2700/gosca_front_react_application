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
/** 웹이 받았다고 알리지 않은 누름은 처음 보낸 때부터 이 시간 안에서만 다시 보낸다. */
export const RESEND_WINDOW_MS = 60_000;
/** 웹이 누름을 받으면 보내는 확인(`{ type, key }`). key 는 앱이 누름마다 붙인 ackKey. */
export const PUSH_OPEN_ACK = "GOSCA_PUSH_OPEN_ACK";
const MAX_HELD = 10;
/**
 * 회원 웹이 아닌 화면(결제 PG 카드 인증·옛 지점 화면)에 있는 동안 들고 있는 누름의 기한.
 * 카드 인증처럼 몇 분 걸리는 일은 기다리되, 한참 뒤 돌아왔을 때 옛 누름으로 화면이 갑자기 옮겨지지 않게 한다.
 */
export const WAITING_MAX_AGE_MS = 5 * 60_000;

/** at: 누른 시각. 회원 웹이 아닌 화면(결제 PG·옛 지점 화면)에 오래 머문 뒤 옛 누름으로 화면이 갑자기 옮겨지지 않게 쓴다. */
type Held = { data: PushData; ackKey: string; at: number };
type Sent = Held & { firstSentAt: number };

/**
 * 누름을 웹에 넘기는 대기열.
 * - 웹뷰가 페이지를 읽는 중(onLoadStart~onLoadEnd)에는 들고 있다가, 로드가 끝나거나 준비 신호(GOSCA_WEB_READY)가 오면 보낸다.
 * - 누름마다 ackKey 를 붙여 보내고, 웹이 그 누름을 받았다고 알리면(GOSCA_PUSH_OPEN_ACK) 더 보내지 않는다.
 * - 받았다는 알림이 없으면(읽는 중 페이지에서 사라짐, 앞 페이지가 늦게 보낸 준비 신호 등) 로드 끝·준비 신호마다
 *   처음 보낸 지 60초 안에서 다시 보낸다. 같은 페이지의 중복은 웹이 messageId·ackKey 로 거른다.
 * 받음 확인으로만 멈추므로, 준비 신호가 어느 페이지 것인지 몰라도 누름을 잃거나 다음 페이지로 되풀이하지 않는다.
 * 받음 확인을 지원한다고 알리지 않은 옛 웹(준비 신호에 ack 없음)은 예전처럼 준비 신호를 받음으로 보고 멈춘다.
 */
/** 같은 페이지 주소인지(# 뒤는 보지 않음). 모르면 다르다고 본다. */
function sameDocUrl(a: string, b: string): boolean {
  if (!a || !b) return false;
  return a.split("#")[0] === b.split("#")[0];
}

export class PushOpenQueue {
  private seen = new Map<string, number>();
  private waiting: Held[] = [];
  private unacked: Sent[] = [];
  private loaded = false;
  /** 지금 페이지의 로드가 끝났는지(onLoadEnd). 끝나기 전 준비 신호는 앞 페이지가 늦게 보낸 것일 수 있다. */
  private loadEnded = false;
  /** 이 페이지가 받음 확인 없이 준비 신호만 보낸 옛 웹인지(준비 신호 뒤 보낸 것은 받은 것으로 봄). 페이지가 바뀌면 지움. */
  private readyWithoutAck = false;
  /** 지금 페이지(읽는 중 포함)가 회원 웹인지. 아니면(결제 PG 등) 준비 신호가 와도 보내지 않는다. */
  private pageOwn = true;
  /** 지금 읽기 시작한 페이지 주소(onLoadStart). 안드로이드 화면 안 이동도 여기로 온다. */
  private loadingUrl = "";
  /** 로드가 끝나기 전에 ack 없는 준비 신호를 보낸 페이지 주소. 로드가 끝난 주소와 같으면 옛 웹으로 본다. */
  private noAckReadyUrl = "";
  private seq = 0;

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
    this.seq += 1;
    const held: Held = {
      data,
      ackKey: `${now.toString(36)}-${this.seq}`,
      at: now,
    };
    if (this.loaded) {
      this.deliver(held, now);
    } else {
      this.waiting.push(held);
      if (this.waiting.length > MAX_HELD) this.waiting.shift();
    }
    return true;
  }

  /** 웹뷰가 새 페이지를 읽기 시작했다(onLoadStart). 로드가 끝날 때까지 새 누름은 들고 있는다. */
  webUnloaded(loadingUrl = "", loadingOwnWeb = true): void {
    this.pageOwn = loadingOwnWeb;
    this.loaded = false;
    this.loadEnded = false;
    this.readyWithoutAck = false;
    this.loadingUrl = loadingUrl;
    this.noAckReadyUrl = "";
  }

  /**
   * 웹뷰 로드가 끝났다(onLoadEnd). 받았다는 알림이 없는 것을 다시, 들고 있던 것을 보낸다.
   * ownWeb=false: 결제 PG 같은 바깥 페이지다 → 보내지 않고 회원 웹이 다시 뜰 때까지 들고 있는다.
   */
  webLoaded(ownWeb = true, loadedUrl = ""): void {
    this.loadEnded = true;
    this.pageOwn = ownWeb;
    if (!ownWeb) {
      this.loaded = false;
      return;
    }
    this.loaded = true;
    this.resendUnacked();
    // 옛 웹이 로드 중에 준비 신호를 보냈다(보통 그렇다) → 이 페이지는 받음 확인을 안 보낸다. 다시 보낸 것까지로 끝낸다.
    // (같은 페이지에 같은 누름을 다시 보내도 옛 웹이 id 로 걸러 준다)
    if (sameDocUrl(this.noAckReadyUrl, loadedUrl)) this.markOldWeb();
    this.flushWaiting();
  }

  /**
   * 웹이 `GOSCA_WEB_READY` 를 보냈다. 받았다는 알림이 없는 것을 다시, 들고 있던 것을 보낸다.
   * ackSupported: 준비 신호에 받음 확인 지원(ack)을 실었는지. 없으면 옛 웹이라 이번에 보낸 것으로 끝낸다.
   * senderUrl: 보낸 문서 주소. 아이폰만 믿을 수 있다(안드로이드는 그 순간의 웹뷰 주소가 실림) → 안드로이드는 "" 로 넘긴다.
   */
  webReady(ackSupported = false, senderUrl = ""): void {
    // 바깥 페이지를 읽는 중에 앞 회원 웹 페이지의 준비 신호가 늦게 왔다 → 바깥 페이지에 보내지 않는다.
    if (!this.pageOwn) return;
    this.loaded = true;
    this.resendUnacked();
    if (!ackSupported) {
      // 옛 웹의 준비 신호를 받음으로 보는 때:
      // - 로드가 끝난 뒤 온 것
      // - 지금 읽는 페이지(주소가 같음)가 보낸 것: 안드로이드 화면 안 이동은 onLoadEnd 가 오지 않는다
      // 다른 주소에서 읽는 중에 온 것은 앞 페이지의 늦은 신호일 수 있다 → 로드가 끝난 주소와 같을 때만 판정한다.
      if (this.loadEnded || sameDocUrl(senderUrl, this.loadingUrl))
        this.markOldWeb();
      else this.noAckReadyUrl = senderUrl;
    }
    this.flushWaiting();
  }

  private markOldWeb(): void {
    this.unacked = [];
    this.readyWithoutAck = true;
  }

  /** 웹이 그 누름을 받았다(GOSCA_PUSH_OPEN_ACK). */
  webAck(ackKey: unknown): void {
    if (typeof ackKey !== "string" || !ackKey) return;
    this.unacked = this.unacked.filter((item) => item.ackKey !== ackKey);
  }

  /** 시험용: 아직 못 보낸 개수 */
  get waitingCount(): number {
    return this.waiting.length;
  }

  /** 시험용: 받았다는 알림을 기다리는 개수 */
  get unackedCount(): number {
    return this.unacked.length;
  }

  private resendUnacked(): void {
    const now = this.now();
    this.unacked = this.unacked.filter(
      (item) => now - item.firstSentAt <= RESEND_WINDOW_MS,
    );
    for (const item of this.unacked)
      this.send({ ...item.data, ackKey: item.ackKey });
  }

  /** 들고 있던 누름을 보낸다. 누른 지 5분(WAITING_MAX_AGE_MS)이 지난 것은 버린다. */
  private flushWaiting(): void {
    const items = this.waiting;
    this.waiting = [];
    const now = this.now();
    for (const item of items) {
      if (now - item.at > WAITING_MAX_AGE_MS) continue;
      this.deliver(item, now);
    }
  }

  private deliver(item: Held, now: number): void {
    this.send({ ...item.data, ackKey: item.ackKey });
    if (this.readyWithoutAck) return; // 옛 웹: 준비된 페이지에 보낸 것은 받은 것으로 본다
    this.unacked.push({ ...item, firstSentAt: now });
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
