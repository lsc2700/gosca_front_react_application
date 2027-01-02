import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Image, Text, View } from "react-native";
import {
  NativeAd,
  NativeAdView,
  NativeAsset,
  NativeAssetType,
} from "react-native-google-mobile-ads";
import { ADMOB_NATIVE_UNIT_ID } from "./adMobConfig";
import { createNativeAdRotator } from "./nativeAdRotator";

export type NativeFeedFrame = {
  slot: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type NativeAdController = {
  /** 웹뷰를 다시 그리지 않고 광고 칸만 옮기거나 화면 밖으로 치운다. */
  place: (frame: NativeFeedFrame | null) => void;
};

/**
 * 화면 밖에 두되 구글 최소(32)보다 크게 잡아 둔다.
 * 8px로 만들면 광고가 그 크기에 묶여, 나중에 칸으로 옮겨도 내용이 비어 있다.
 */
const parked = {
  opacity: 1,
  left: 0,
  top: -4000,
  width: 360,
  height: 50,
};

const TALL_CARD_MIN_HEIGHT = 68;

/** 구글 기준: 광고 표시는 가로세로 15px 이상이고 늘 보여야 한다. */
function AdLabel() {
  return (
    <Text
      allowFontScaling={false}
      style={{
        minWidth: 24,
        height: 18,
        lineHeight: 18,
        fontSize: 12,
        fontWeight: "700",
        color: "#475569",
      }}
    >
      광고
    </Text>
  );
}

/**
 * 목록 칸 위에 네이티브 고급형을 겹친다.
 * 가로는 웹이 준 칸을 꽉 채우고, 세로는 웹이 준 50~60px 안에 아이콘·광고 표시·제목 두 줄·버튼을 넣는다.
 * 영상 미디어는 넣지 않는다. 50px 칸 밖으로 뚫고 나와 버튼을 가리기 때문이다.
 * 광고가 켜졌다 꺼질 때 뷰를 없애지 않는다. 없애면 웹뷰 레이아웃이 같이 멈추기 때문이다.
 * 앱을 열 때 뜨는 앱 오프닝 광고는 쓰지 않는다.
 */
export const GoscaAdMobNative = forwardRef<
  NativeAdController,
  { onStatus: (status: "loading" | "ok" | "fail") => void }
>(function GoscaAdMobNative({ onStatus }, ref) {
  const hostRef = useRef<View>(null);
  const [ad, setAd] = useState<NativeAd | null>(null);
  const [box, setBox] = useState(parked);
  const slotRef = useRef<string | null>(null);
  const rotatorRef = useRef<ReturnType<
    typeof createNativeAdRotator<NativeAd, NativeFeedFrame>
  > | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      place: (frame) => {
        const usable = frame && frame.width >= 32 && frame.height >= 32;
        // 앞 칸의 숨김보다 새 칸이 먼저 오면, 앞 칸을 닫은 것으로 쳐야 광고를 바꾸고 만료도 본다.
        if (usable && slotRef.current && slotRef.current !== frame.slot) {
          rotatorRef.current?.place(null);
        }
        slotRef.current = usable ? frame.slot : null;
        rotatorRef.current?.place(usable ? frame : null);
      },
    }),
    [],
  );

  useEffect(() => {
    if (!ADMOB_NATIVE_UNIT_ID) {
      onStatus("fail");
      return undefined;
    }
    const rotator = createNativeAdRotator<NativeAd, NativeFeedFrame>({
      load: () => NativeAd.createForAdRequest(ADMOB_NATIVE_UNIT_ID),
      onAd: setAd,
      onFrame: (frame) => {
        setBox(
          frame
            ? {
                opacity: 1,
                left: frame.x,
                top: frame.y,
                width: frame.width,
                height: frame.height,
              }
            : parked,
        );
      },
      onStatus,
    });
    rotatorRef.current = rotator;
    rotator.start();
    return () => {
      rotatorRef.current = null;
      rotator.dispose();
    };
  }, [onStatus]);

  // 새 광고로 바뀌어 화면에서 빠진 뒤에 앞 광고를 정리한다.
  useEffect(() => () => ad?.destroy(), [ad]);

  // 웹이 72px 안팎을 주면 표시를 아이콘 아래에 두고 글자를 키운다. 예전 웹의 낮은 칸에서는 한 줄 위에 둔다.
  const tall = box.height >= TALL_CARD_MIN_HEIGHT;
  const iconSize = tall ? 34 : 36;

  return (
    <View
      ref={hostRef}
      pointerEvents={box.top < 0 ? "none" : "box-none"}
      collapsable={false}
      style={{ position: "absolute", overflow: "hidden", ...box }}
    >
      {ad ? (
        <NativeAdView
          nativeAd={ad}
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            backgroundColor: "#fff",
            borderRadius: 14,
            borderWidth: 1,
            borderColor: "#DDE4EE",
            paddingLeft: 12,
            paddingRight: 8,
            overflow: "hidden",
          }}
        >
          {/* 아이콘이 없는 광고로 바뀌어도 칸을 없애지 않는다. 없애면 광고 뷰가 앞 광고의 아이콘 칸을 계속 들고 있다. */}
          <View
            style={{
              alignItems: "center",
              marginRight: ad.icon || tall ? 10 : 0,
            }}
          >
            <NativeAsset assetType={NativeAssetType.ICON}>
              <Image
                source={ad.icon ? { uri: ad.icon.url } : undefined}
                resizeMode="contain"
                style={{
                  width: ad.icon ? iconSize : 0,
                  height: ad.icon || !tall ? iconSize : 0,
                                  borderRadius: 6,
                }}
              />
            </NativeAsset>
            {tall ? <AdLabel /> : null}
          </View>
          <View style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
            {tall ? null : <AdLabel />}
            <NativeAsset assetType={NativeAssetType.HEADLINE}>
              <Text
                allowFontScaling={false}
                numberOfLines={2}
                style={{ fontSize: tall ? 14 : 12, lineHeight: tall ? 20 : 15, fontWeight: "600", color: "#26364D" }}
              >
                {ad.headline}
              </Text>
            </NativeAsset>
          </View>
          {/* 오른쪽 위에는 구글이 광고 선택 표시를 겹친다. 버튼을 아래로 내려 겹치지 않게 한다. */}
          <NativeAsset assetType={NativeAssetType.CALL_TO_ACTION}>
            <Text
              allowFontScaling={false}
              numberOfLines={2}
              style={{
                alignSelf: "flex-end",
                marginBottom: 4,
                maxWidth: 96,
                paddingHorizontal: 6,
                paddingVertical: 2,
                textAlign: "center",
                fontSize: tall ? 13 : 11,
                lineHeight: tall ? 18 : 13,
                fontWeight: "500",
                color: "#475D7C",
              }}
            >
              {ad.callToAction}
            </Text>
          </NativeAsset>
        </NativeAdView>
      ) : null}
    </View>
  );
});
