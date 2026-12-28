/** Only route Gosca's own listing. Never pass a web-supplied address to iOS. */
export function goscaListing(url: unknown) {
  return typeof url === "string" &&
    /^(?:https|itms-apps):\/\/(?:apps|itunes)\.apple\.com\/(?:[a-z]{2}\/)?app\/(?:[^/?#]+\/)?id1505155896(?:[?#]|$)/i.test(url);
}

type StoreActions = {
  canOpenURL(url: string): Promise<boolean>;
  openURL(url: string): Promise<unknown>;
  unavailable(): void;
};

export function createIosStoreOpener(actions: StoreActions) {
  let busy = false;
  let last = -Infinity;
  return async (review: boolean) => {
    // Older web clients retry after 1.2s and 3.2s.
    if (busy || Date.now() - last < 4000) return;
    busy = true;
    last = Date.now();
    const target = "itms-apps://apps.apple.com/kr/app/id1505155896" +
      (review ? "?action=write-review" : "");
    try {
      if (await actions.canOpenURL(target)) {
        await actions.openURL(target);
        return;
      }
    } catch {
      // Do not fall back to Safari. Managed phones can block the store.
    } finally {
      busy = false;
    }
    actions.unavailable();
  };
}
