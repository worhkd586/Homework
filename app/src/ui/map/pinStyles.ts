import { StyleSheet } from 'react-native';
import { colors } from '../theme';

/** 지도 핀: 코스 번호(검정), 후보(흰 바탕), 고른 후보(코랄) */
export const pinStyles = StyleSheet.create({
  pin: { minWidth: 28, height: 28, paddingHorizontal: 6, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent, borderWidth: 2, borderColor: colors.onAccent },
  pinOption: { backgroundColor: colors.onAccent, borderColor: colors.accent, minWidth: 18, height: 18, borderRadius: 9, borderWidth: 2, paddingHorizontal: 0 },
  pinSelected: { backgroundColor: colors.accentStrong, borderColor: colors.onAccent, minWidth: 34, height: 34, borderRadius: 17 },
  pinText: { color: colors.onAccent, fontSize: 13, fontWeight: '800' },
  pinTextOption: { color: colors.accent, fontSize: 11 },
});

