import { StyleSheet } from 'react-native';
import { colors } from '../theme';

/** 지도 핀: 코스 번호(코랄, 타임라인 점과 같은 색), 후보(흰 점), 고른 후보(검정 점) */
export const pinStyles = StyleSheet.create({
  pin: { minWidth: 28, height: 28, paddingHorizontal: 6, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentStrong, borderWidth: 2, borderColor: colors.onAccent },
  pinOption: { backgroundColor: colors.onAccent, borderColor: colors.text, minWidth: 14, width: 14, height: 14, borderRadius: 7, borderWidth: 2, paddingHorizontal: 0 },
  pinSelected: { backgroundColor: colors.text, borderColor: colors.onAccent, minWidth: 20, width: 20, height: 20, borderRadius: 10, borderWidth: 2, paddingHorizontal: 0 },
  pinText: { color: colors.onAccent, fontSize: 13, fontWeight: '800' },
  pinTextOption: { color: colors.text, fontSize: 1 },
});

/** 핀 지름 (웹 미리보기에서 가운데 맞추기용) */
export const PIN_SIZE = { stop: 28, option: 14, selected: 20 } as const;
