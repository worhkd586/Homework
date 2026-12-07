import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Text from './Text';
import PlacePhoto from './PlacePhoto';
import Photo from './Photo';
import { colors, radius } from './theme';
import type { Course, Place, PlaceCategory } from '../domain/types';
import { CATEGORY_EMOJI, CATEGORY_LABEL } from '../domain/timeSlots';
import type { StopSuggestion } from '../services/recommend/CourseRecommender';
import { popularityLabel } from '../services/recommend/RuleBasedRecommender';
import { openLink, placeProvider, recommender } from '../lib/services';
import Segmented from './Segmented';
import PlaceMap from './map/PlaceMap';
import type { MapPin } from './map/mapGeometry';

const CATEGORIES: PlaceCategory[] = ['restaurant', 'cafe', 'culture', 'activity', 'walk', 'shop', 'bar'];
const PAGE = 10;

interface Props {
  course: Course;
  /** 넣을 자리 (바꾸기면 바꿀 일정의 자리) */
  index: number;
  mode: 'add' | 'replace';
  /** place가 없으면 '알아서 골라줘': category를 골랐으면 그 종류 중에서 추천 */
  onPick: (place?: Place, category?: PlaceCategory) => void;
  onClose?: () => void;
  /** 결과 화면 아래에 늘 펼쳐 두는 목록: 닫기·알아서 골라줘 없이, 더 내리면 계속 보여 준다 */
  inline?: boolean;
  /** inline일 때 화면 끝까지 내리면 바뀌는 값 (바뀔 때마다 더 보여 준다) */
  moreTick?: number;
}

/**
 * 다른 곳 고르기 / 일정 추가: 그 자리에 어울리는 곳을 점수 순 리스트로 보여 준다.
 * 사진 · 후기 수 · 앞 일정에서 걸리는 시간 · 이유가 함께 나오고, 종류로 좁히거나 이름으로 찾을 수 있다.
 */
export default function PlaceSuggestionList({ course, index, mode, onPick, onClose, inline, moreTick = 0 }: Props) {
  const current = mode === 'replace' ? course.stops[index] : undefined;
  const [category, setCategory] = useState<PlaceCategory | undefined>(current?.place.category);
  const [items, setItems] = useState<StopSuggestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [shown, setShown] = useState(PAGE);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Place[] | null>(null);
  /** 고른 곳을 바로 넣지 않고 먼저 구경하는 화면 */
  const [preview, setPreview] = useState<{ place: Place; reason?: string } | null>(null);
  /** 목록으로 볼지 지도로 볼지 */
  const [view, setView] = useState<'list' | 'map'>('list');
  /** 지도에서 누른 후보 (아래 카드로 보여 준다) */
  const [mapPick, setMapPick] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setShown(PAGE);
    (async () => {
      // 바꾸기면 그 일정을 뺀 코스 기준으로 (앞뒤 이동시간이 맞게)
      const base = mode === 'replace' ? await recommender.removeStop(course, index) : course;
      const list = await recommender.suggestStops(base, index, { category, avoidIds: current ? [current.place.id] : [], limit: inline ? 120 : 40 });
      if (alive) {
        setItems(list);
        setLoading(false);
      }
    })().catch(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [course, index, mode, category]);

  // 끝까지 내리면 다음 묶음을 보여 준다
  useEffect(() => {
    if (inline && moreTick > 0) setShown((n) => n + PAGE * 2);
  }, [inline, moreTick]);

  const filtered = useMemo(
    () => items.filter((s) => !query || s.place.name.includes(query) || s.place.description.includes(query)),
    [items, query],
  );

  // 지도: 코스 일정은 검정 번호, 후보는 흰 점(위 20곳), 누른 후보는 코랄
  const onMap = useMemo(() => filtered.slice(0, 20), [filtered]);
  const mapPins = useMemo<MapPin[]>(() => {
    const stops = course.stops
      .filter((_, i) => !(mode === 'replace' && i === index))
      .map((st) => ({ id: `stop-${st.place.id}`, location: st.place.location, label: String(course.stops.indexOf(st) + 1), tone: 'stop' as const, title: `코스 ${course.stops.indexOf(st) + 1}. ${st.place.name}` }));
    const options = onMap.map((s, i) => ({
      id: s.place.id,
      location: s.place.location,
      label: '',
      tone: mapPick === s.place.id ? ('selected' as const) : ('option' as const),
      title: `후보 ${i + 1}. ${s.place.name}`,
    }));
    return [...stops, ...options];
  }, [course, index, mode, onMap, mapPick]);
  const picked = onMap.find((s) => s.place.id === mapPick);

  async function searchKakao() {
    if (!query.trim()) return;
    setFound(await placeProvider.searchPlaces(query.trim(), course.request.regionId).catch(() => []));
  }

  if (preview) {
    const p = preview.place;
    const mapUrl = p.url ?? `https://map.kakao.com/link/search/${encodeURIComponent(p.name)}`;
    return (
      <View>
        <Pressable accessibilityRole="button" onPress={() => setPreview(null)} hitSlop={8} style={styles.back} accessibilityLabel="목록으로">
          <Text style={styles.backText}>‹ 목록으로</Text>
        </Pressable>
        <Photo
          style={styles.previewPhoto}
          loadKey={p.id}
          load={() => placeProvider.photosOf?.(p) ?? Promise.resolve(undefined)}
          emoji={CATEGORY_EMOJI[p.category]}
          label={`${p.name} 사진`}
        />
        <Text style={styles.previewName}>{p.name}</Text>
        <Text style={styles.previewMeta}>
          {CATEGORY_LABEL[p.category]} · {popularityLabel(p)}
        </Text>
        {!!p.description && <Text style={styles.previewDesc}>{p.description}</Text>}
        {!!preview.reason && preview.reason !== popularityLabel(p) && <Text style={styles.reason}>{preview.reason}</Text>}
        <Pressable style={styles.mapLink} onPress={() => openLink(mapUrl)} accessibilityRole="link" accessibilityLabel="카카오맵에서 별점·후기 보기">
          <Text style={styles.mapLinkText}>카카오맵에서 별점·후기 보기 ↗</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={[styles.confirm]} onPress={() => onPick(p)} accessibilityLabel={mode === 'replace' ? '이걸로 바꾸기' : '여기에 추가'}>
          <Text style={styles.buttonText}>{mode === 'replace' ? '이걸로 바꾸기' : '여기에 추가'}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View>
      {!inline && (
        <View style={styles.top}>
          <Text style={styles.ask}>{mode === 'replace' ? '어떤 곳으로 바꿀까요?' : '어떤 곳을 넣을까요?'}</Text>
          <Pressable accessibilityRole="button" onPress={onClose} hitSlop={12} style={styles.close} accessibilityLabel="닫기">
            <Text style={styles.muted}>✕</Text>
          </Pressable>
        </View>
      )}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: inline ? 12 : 6 }} contentContainerStyle={{ gap: 6 }}>
        <Pressable accessibilityRole="button" accessibilityState={{ selected: !category }} style={[styles.chip, !category && styles.chipOn]} onPress={() => setCategory(undefined)}>
          <Text style={[styles.chipText, !category && styles.chipTextOn]}>전체</Text>
        </Pressable>
        {CATEGORIES.map((c) => (
          <Pressable accessibilityRole="button" accessibilityState={{ selected: category === c }} key={c} style={[styles.chip, category === c && styles.chipOn]} onPress={() => setCategory(c)}>
            <Text style={[styles.chipText, category === c && styles.chipTextOn]}>
              {CATEGORY_LABEL[c]}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      <View style={{ marginTop: 12 }}>
        <Segmented
          options={[
            { id: 'list', label: '목록' },
            { id: 'map', label: '지도' },
          ]}
          value={view}
          onChange={(v) => {
            setView(v as 'list' | 'map');
            setMapPick(null);
          }}
        />
      </View>

      {!inline && (
        <Pressable
          accessibilityRole="button"
          style={styles.autoPick}
          onPress={() => onPick(undefined, category)}
          accessibilityLabel={category ? `${CATEGORY_LABEL[category]} 중에서 알아서 고르기` : '알아서 고르기'}
        >
          <Text style={styles.autoPickText}>{category ? `${CATEGORY_LABEL[category]} 중에서 ` : ''}알아서 고르기</Text>
        </Pressable>
      )}

      {view === 'list' && (
        <View style={styles.searchRow}>
          <TextInput
            style={styles.input}
            placeholder="이름으로 찾기 (예: 어니언)"
            placeholderTextColor={colors.muted}
            value={query}
            onChangeText={(t) => {
              setQuery(t);
              setFound(null);
            }}
            onSubmitEditing={searchKakao}
            returnKeyType="search"
          />
        </View>
      )}

      {loading ? (
        <ActivityIndicator color={colors.accent} style={{ marginVertical: 16 }} />
      ) : view === 'map' ? (
        <View style={{ marginTop: 10 }}>
          <PlaceMap pins={mapPins} onPressPin={(id) => setMapPick(id.startsWith('stop-') ? null : id)} style={{ height: inline ? 320 : 280 }} />
          <Text style={styles.small}>
            {onMap.length ? '흰 점을 누르면 아래에 장소가 나와요.' : '조건에 맞는 곳이 없어요. 종류를 바꿔 보세요.'}
          </Text>
          {picked && (
            <Pressable accessibilityRole="button" style={styles.row} onPress={() => setPreview({ place: picked.place, reason: picked.reason })} accessibilityLabel={`${picked.place.name} 자세히 보기`}>
              <PlacePhoto place={picked.place} size={60} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {picked.place.name}
                </Text>
                <Text style={styles.pop} numberOfLines={1}>
                  {popularityLabel(picked.place)}
                </Text>
                <Text style={styles.reason} numberOfLines={2}>
                  {picked.reason}
                </Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          )}
        </View>
      ) : (
        <>
          <Text style={styles.small}>
            {filtered.length
              ? inline
                ? `인기·동선 순서예요 · ${filtered.length}곳 · 눌러서 코스 끝에 추가`
                : `이 자리에 어울리는 순서예요 · ${filtered.length}곳`
              : '조건에 맞는 곳이 없어요. 종류를 바꾸거나 이름으로 찾아보세요.'}
          </Text>
          {filtered.slice(0, shown).map((s, i) => (
            <Pressable accessibilityRole="button" key={s.place.id} style={styles.row} onPress={() => setPreview({ place: s.place, reason: s.reason })} accessibilityLabel={`${s.place.name} 자세히 보기`}>
              <PlacePhoto place={s.place} size={60} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {i < 3 ? `${i + 1}. ` : ''}
                  {s.place.name}
                </Text>
                <Text style={styles.pop} numberOfLines={1}>
                  {popularityLabel(s.place)}
                </Text>
                <Text style={styles.small} numberOfLines={1}>
                  {CATEGORY_LABEL[s.place.category]} · {s.place.tags[s.place.tags.length - 1] ?? s.place.description}
                </Text>
                <Text style={styles.reason} numberOfLines={2}>
                  {s.reason}
                </Text>
              </View>
            </Pressable>
          ))}
          {filtered.length > shown && (
            <Pressable accessibilityRole="button" style={styles.more} onPress={() => setShown(shown + PAGE)}>
              <Text style={styles.chipText}>{inline ? `내리면 더 나와요 (${filtered.length - shown}곳 더)` : `더 보기 (${filtered.length - shown}곳 더)`}</Text>
            </Pressable>
          )}
          {!!query.trim() && (
            <Pressable accessibilityRole="button" style={styles.more} onPress={searchKakao}>
              <Text style={styles.chipText}>🔎 ‘{query.trim()}’ 카카오맵에서 찾기</Text>
            </Pressable>
          )}
          {found?.map((p) => (
            <Pressable accessibilityRole="button" key={`found-${p.id}`} style={styles.row} onPress={() => setPreview({ place: p })} accessibilityLabel={`${p.name} 자세히 보기`}>
              <PlacePhoto place={p} size={60} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {p.name}
                </Text>
                <Text style={styles.small} numberOfLines={1}>
                  {CATEGORY_LABEL[p.category]} · {popularityLabel(p)} · {p.description}
                </Text>
              </View>
            </Pressable>
          ))}
          {found && found.length === 0 && <Text style={styles.small}>카카오맵에서도 찾지 못했어요.</Text>}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ask: { flex: 1, color: colors.text, fontSize: 15, fontWeight: '800' },
  chevron: { color: colors.muted, fontSize: 22, paddingHorizontal: 4 },
  button: { minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: radius.pill, backgroundColor: colors.surface },
  buttonText: { color: colors.onAccent, fontSize: 14, fontWeight: '700' },
  close: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  chip: { paddingHorizontal: 12, minHeight: 36, justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: colors.line },
  autoPick: { marginTop: 10, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.surface },
  autoPickText: { color: colors.text, fontSize: 15, fontWeight: '700' },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { color: colors.text, fontSize: 13 },
  chipTextOn: { color: colors.onAccent, fontWeight: '700' },
  searchRow: { marginTop: 10 },
  input: { borderWidth: 1, borderColor: colors.line, color: colors.text, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  row: { flexDirection: 'row', gap: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, alignItems: 'center' },
  name: { color: colors.text, fontSize: 15, fontWeight: '700' },
  small: { color: colors.muted, fontSize: 12, marginTop: 6 },
  reason: { color: colors.ok, fontSize: 12, marginTop: 3 },
  pop: { color: colors.text, fontSize: 13, fontWeight: '800', marginTop: 3 },
  muted: { color: colors.muted, fontSize: 16 },
  back: { minHeight: 40, justifyContent: 'center', alignSelf: 'flex-start' },
  backText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  previewPhoto: { width: '100%', aspectRatio: 16 / 10, borderRadius: radius.card, marginTop: 4 },
  previewName: { color: colors.text, fontSize: 20, fontWeight: '800', marginTop: 14 },
  previewMeta: { color: colors.muted, fontSize: 13, marginTop: 4 },
  previewDesc: { color: colors.text, fontSize: 14, marginTop: 10, lineHeight: 20 },
  mapLink: { marginTop: 14, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: colors.text },
  mapLinkText: { color: colors.text, fontSize: 14, fontWeight: '700' },
  confirm: { marginTop: 8, minHeight: 50, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.accentStrong },
  more: { marginTop: 10, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: colors.line },
});
