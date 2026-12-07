import { useMemo, useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Text from '../Text';
import { colors } from '../theme';
import type { LatLng } from '../../domain/types';
import { boundsOf, project, type MapPin } from './mapGeometry';
import { PIN_SIZE, pinStyles } from './pinStyles';

interface Props {
  pins: MapPin[];
  route?: LatLng[];
  onPressPin?: (id: string) => void;
  style?: StyleProp<ViewStyle>;
  /** 지도 위에 얹을 것 (접기 버튼 등) */
  children?: ReactNode;
}

/**
 * 웹 미리보기용: 지도 타일 없이 위치 관계만 그린다 (북쪽이 위).
 * 실제 앱(iPhone)은 PlaceMap.tsx의 Apple 지도를 쓴다.
 */
export default function PlaceMap({ pins, route, onPressPin, style, children }: Props) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  const bounds = useMemo(() => boundsOf([...pins.map((p) => p.location), ...(route ?? [])]), [pins, route]);
  const at = (p: LatLng) => (bounds ? project(p, bounds, size.w, size.h, 28) : { x: 0, y: 0 });

  const segments = (route ?? []).slice(1).map((p, i) => {
    const a = at(route![i]);
    const b = at(p);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    return { key: i, left: (a.x + b.x) / 2 - len / 2, top: (a.y + b.y) / 2 - 1.5, width: len, angle };
  });
  const ordered = [...pins].sort((a, b) => (a.tone === 'option' ? 0 : 1) - (b.tone === 'option' ? 0 : 1));

  return (
    <View style={[styles.wrap, style]} onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {size.w > 0 &&
        segments.map((s) => (
          <View key={s.key} pointerEvents="none" style={[styles.line, { left: s.left, top: s.top, width: s.width, transform: [{ rotate: `${s.angle}rad` }] }]} />
        ))}
      {size.w > 0 &&
        ordered.map((p) => {
          const { x, y } = at(p.location);
          const d = PIN_SIZE[p.tone];
          return (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              accessibilityLabel={p.title}
              onPress={() => onPressPin?.(p.id)}
              hitSlop={12}
              style={[styles.pin, p.tone === 'option' && styles.pinOption, p.tone === 'selected' && styles.pinSelected, { position: 'absolute', left: x - d / 2, top: y - d / 2 }]}
            >
              <Text style={[styles.pinText, p.tone === 'option' && styles.pinTextOption]}>{p.label}</Text>
            </Pressable>
          );
        })}
      {Platform.OS === 'web' && <Text style={styles.note}>웹 미리보기 · 앱에서는 실제 지도</Text>}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { height: 180, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.surface },
  line: { position: 'absolute', height: 3, backgroundColor: colors.accentStrong, opacity: 0.6 },
  note: { position: 'absolute', left: 8, bottom: 6, fontSize: 10, color: colors.muted },
  ...pinStyles,
});
