import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import Text from '../Text';
import { colors } from '../theme';
import type { LatLng } from '../../domain/types';
import { regionOf, type MapPin } from './mapGeometry';
import { pinStyles } from './pinStyles';

interface Props {
  pins: MapPin[];
  /** 코스 동선: 이 순서대로 선을 잇는다 */
  route?: LatLng[];
  onPressPin?: (id: string) => void;
  style?: StyleProp<ViewStyle>;
  /** 지도 위에 얹을 것 (접기 버튼 등) */
  children?: ReactNode;
}

/**
 * 장소 지도 (iPhone은 Apple 지도라 키·비용 없음, Expo Go에서도 바로 된다).
 * 웹 미리보기는 PlaceMap.web.tsx가 대신한다.
 */
export default function PlaceMap({ pins, route, onPressPin, style, children }: Props) {
  const ref = useRef<MapView>(null);
  const points = useMemo(() => [...pins.map((p) => p.location), ...(route ?? [])], [pins, route]);
  const fitKey = pins.map((p) => p.id).join('|');
  const initial = useMemo(() => regionOf(points), [fitKey]);

  // 찍힌 곳이 바뀌면 (다른 종류, 다른 코스) 모두 보이게 다시 맞춘다
  useEffect(() => {
    if (!points.length) return;
    ref.current?.fitToCoordinates(
      points.map((p) => ({ latitude: p.lat, longitude: p.lng })),
      { edgePadding: { top: 48, right: 40, bottom: 40, left: 40 }, animated: true },
    );
  }, [fitKey]);

  return (
    <View style={[styles.wrap, style]}>
      <MapView ref={ref} style={StyleSheet.absoluteFill} initialRegion={initial} toolbarEnabled={false} rotateEnabled={false} pitchEnabled={false}>
        {route && route.length > 1 && (
          <Polyline coordinates={route.map((p) => ({ latitude: p.lat, longitude: p.lng }))} strokeColor={colors.accentStrong} strokeWidth={3} lineDashPattern={[8, 6]} />
        )}
        {pins.map((p) => (
          <Marker
            key={`${p.id}-${p.tone}`}
            coordinate={{ latitude: p.location.lat, longitude: p.location.lng }}
            onPress={() => onPressPin?.(p.id)}
            tracksViewChanges={false}
            zIndex={p.tone === 'option' ? 1 : 2}
            accessibilityLabel={p.title}
          >
            {/* 작은 점도 손가락으로 누르기 쉽게 투명한 여백을 둔다 */}
            <View style={{ padding: p.tone === 'stop' ? 4 : 12 }}>
              <View style={[styles.pin, p.tone === 'option' && styles.pinOption, p.tone === 'selected' && styles.pinSelected]}>
                <Text style={[styles.pinText, p.tone === 'option' && styles.pinTextOption]}>{p.label}</Text>
              </View>
            </View>
          </Marker>
        ))}
      </MapView>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { height: 180, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.surface },
  ...pinStyles,
});
