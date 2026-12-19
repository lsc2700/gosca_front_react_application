/**
 * 웹 `goscaLiveActivityToken` 이벤트로 넘기는 토큰 (약속 8-4).
 * - START / ACTIVITY: 아이폰 라이브 액티비티 토큰. 웹 로드 뒤, GOSCA_WEB_READY 때 보낸다(웹이 중복을 거름).
 * - DEVICE: 이 기기의 FCM 등록 토큰. 서버가 조용한 갱신(silent=1)을 새 앱 기기에만 보내려고 쓴다.
 *   웹이 준비(GOSCA_WEB_READY)된 뒤에만, 같은 토큰은 페이지 로드(READY)마다 한 번 보낸다.
 *   새 페이지(로그인 뒤 다시 읽기 등)는 앞 페이지가 받은 것을 모르므로 다시 보낸다. 토큰이 바뀌면 새 토큰을 한 번.
 *
 * 이 파일은 React Native 를 쓰지 않는다(node:test 로 시험).
 */
export type LiveTokenKind = "START" | "ACTIVITY" | "DEVICE";
/** owner: ACTIVITY 를 판정한 카드 주인("siteType:uid"). 웹은 지금 주인과 같을 때만 받는다. */
export type LiveTokenDetail = {
  kind: LiveTokenKind;
  token: string;
  owner?: string;
};

export class LiveTokenRelay {
  private readonly send: (detail: LiveTokenDetail) => void;
  private tokens: Partial<Record<LiveTokenKind, string>> = {};
  private sentDevice = new Set<string>();
  private loaded = false;
  private ready = false;
  /** 지금 페이지(읽는 중 포함)가 회원 웹인지 */
  private pageOwn = true;
  /** 주인 판정(GOSCA_LIVE_OWNER) 중인 수. 그동안 ACTIVITY 는 보내지 않는다(앞 사람 토큰이 새 사람으로 올라가지 않게). */
  private activityHolds = 0;
  /** 마지막으로 판정한 카드 주인. 판정 전·로그아웃 뒤에는 비어 있어 ACTIVITY 를 보내지 않는다. */
  private activityOwner = "";

  constructor(send: (detail: LiveTokenDetail) => void) {
    this.send = send;
  }

  setToken(kind: LiveTokenKind, token: string | null | undefined): void {
    if (!token || this.tokens[kind] === token) return;
    this.tokens[kind] = token;
    this.flush();
  }

  /** 로그아웃·주인 바뀜: 앞 사용자의 라이브 액티비티 토큰을 버린다(다음 사용자 계정에 올라가지 않게). */
  dropActivityToken(): void {
    delete this.tokens.ACTIVITY;
    this.activityOwner = "";
  }

  /** 주인 알림을 받은 즉시 부른다. 판정(저장소 읽기·카드 닫기)이 끝날 때까지 ACTIVITY 를 웹에 넣지 않는다. */
  holdActivity(): void {
    this.activityHolds += 1;
  }

  /**
   * 주인 판정 끝: 주인이 바뀌었으면(drop) 앞 사람 ACTIVITY 를 버리고, 아니면 들고 있던 것을 판정한 주인(owner)과 함께 보낸다.
   * 웹은 그 주인이 지금 문서의 주인과 같을 때만 받는다(웹이 주인을 정한 뒤 앱이 판정하기 전 틈에 앞 사람 토큰이 들어가지 않게).
   */
  releaseActivity(drop: boolean, owner: string): void {
    if (drop) delete this.tokens.ACTIVITY;
    this.activityOwner = owner;
    this.activityHolds = Math.max(0, this.activityHolds - 1);
    this.flush();
  }

  webUnloaded(loadingOwnWeb = true): void {
    this.pageOwn = loadingOwnWeb;
    this.loaded = false;
    this.ready = false;
    this.sentDevice.clear();
  }

  /** ownWeb=false: 결제 PG 같은 바깥 페이지 → 토큰을 넣지 않는다(회원 웹이 다시 뜨면 보냄). */
  webLoaded(ownWeb = true): void {
    this.pageOwn = ownWeb;
    this.loaded = ownWeb;
    if (!ownWeb) this.ready = false;
    this.flush();
  }

  webReady(): void {
    if (!this.pageOwn) return; // 바깥 페이지를 읽는 중에 온 늦은 준비 신호
    this.loaded = true;
    this.ready = true;
    this.flush();
  }

  private flush(): void {
    const start = this.tokens.START;
    if (start && this.loaded) this.send({ kind: "START", token: start });
    const activity = this.tokens.ACTIVITY;
    if (
      activity &&
      this.loaded &&
      this.activityHolds === 0 &&
      this.activityOwner
    )
      this.send({
        kind: "ACTIVITY",
        token: activity,
        owner: this.activityOwner,
      });
    const device = this.tokens.DEVICE;
    if (device && this.ready && !this.sentDevice.has(device)) {
      this.sentDevice.add(device);
      this.send({ kind: "DEVICE", token: device });
    }
  }
}

export function buildLiveTokenScript(detail: LiveTokenDetail): string {
  const encoded = JSON.stringify(JSON.stringify(detail));
  return `(function(){try{window.dispatchEvent(new CustomEvent('goscaLiveActivityToken',{detail:JSON.parse(${encoded})}));}catch(e){}})();true;`;
}
