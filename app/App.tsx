import { useEffect, useRef, useState } from 'react';
import { BackHandler, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Course } from './src/domain/types';
import { loadSaved, mergeSaved, newId, today, writeSaved, type DateLog, type SavedCourse, type Verdict } from './src/lib/savedCourses';
import SetupScreen, { type CourseOptions } from './src/screens/SetupScreen';
import ResultScreen from './src/screens/ResultScreen';

/** 지금 보고 있는 코스들. savedIds[i]가 있으면 그 코스는 "내 코스"에 저장된 것 (수정하면 자동 저장) */
interface Current {
  options: Course[];
  selected: number;
  note?: string;
  savedIds: (string | undefined)[];
}

export default function App() {
  const [current, setCurrent] = useState<Current | null>(null);
  const [showResult, setShowResult] = useState(false);
  const [saved, setSaved] = useState<SavedCourse[]>([]);

  // 불러오기가 끝나기 전에 저장하면 (저장 목록이 빈 줄 알고) 원래 코스를 덮어쓸 수 있다 → 끝난 뒤에만 기록한다
  const loaded = useRef(false);
  useEffect(() => {
    loadSaved().then((stored) => {
      loaded.current = true;
      setSaved((current) => {
        if (!current.length) return stored;
        const merged = mergeSaved(current, stored);
        writeSaved(merged);
        return merged;
      });
    });
  }, []);

  // 안드로이드 뒤로가기: 결과 화면이면 선택 화면으로 (보던 코스는 남겨 둔다)
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (showResult) {
        setShowResult(false);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [showResult]);

  function persist(list: SavedCourse[]) {
    setSaved(list);
    if (loaded.current) writeSaved(list);
  }

  function changeCourse(course: Course) {
    if (!current) return;
    const options = current.options.map((c, i) => (i === current.selected ? course : c));
    setCurrent({ ...current, options });
    const id = current.savedIds[current.selected];
    if (id) persist(saved.map((s) => (s.id === id ? { ...s, course, savedAt: new Date().toISOString() } : s)));
  }

  function saveCourse() {
    if (!current || current.savedIds[current.selected]) return;
    const id = newId();
    persist([{ id, savedAt: new Date().toISOString(), course: current.options[current.selected] }, ...saved]);
    setCurrent({ ...current, savedIds: current.savedIds.map((s, i) => (i === current.selected ? id : s)) });
  }

  /** 다녀왔어요: 저장 안 한 코스면 먼저 저장하고, 오늘 날짜로 로그를 만든다 */
  function markVisited() {
    if (!current) return;
    let id = current.savedIds[current.selected];
    let list = saved;
    if (!id) {
      id = newId();
      list = [{ id, savedAt: new Date().toISOString(), course: current.options[current.selected] }, ...saved];
      setCurrent({ ...current, savedIds: current.savedIds.map((s, i) => (i === current.selected ? id : s)) });
    }
    persist(list.map((s) => (s.id === id && !s.log ? { ...s, log: { visitedOn: today(), ratings: {} } } : s)));
  }

  function updateLog(change: (log: DateLog) => DateLog) {
    const id = current?.savedIds[current.selected];
    if (!id) return;
    persist(saved.map((s) => (s.id === id && s.log ? { ...s, log: change(s.log) } : s)));
  }

  function rate(placeId: string, verdict: Verdict) {
    updateLog((log) => {
      const ratings = { ...log.ratings };
      if (ratings[placeId] === verdict) delete ratings[placeId]; // 같은 걸 다시 누르면 취소
      else ratings[placeId] = verdict;
      return { ...log, ratings };
    });
  }

  function openSaved(item: SavedCourse) {
    setCurrent({ options: [item.course], selected: 0, savedIds: [item.id] });
    setShowResult(true);
  }

  function deleteSaved(id: string) {
    persist(saved.filter((s) => s.id !== id));
    if (current) setCurrent({ ...current, savedIds: current.savedIds.map((s) => (s === id ? undefined : s)) });
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {/* 선택 화면은 숨겨만 둬서, 돌아왔을 때 고른 값이 그대로 남아 있게 한다 */}
      <View style={{ flex: 1, display: showResult ? 'none' : 'flex' }}>
        <SetupScreen
          saved={saved}
          hasCurrent={!!current}
          onResume={() => setShowResult(true)}
          onOpenSaved={openSaved}
          onDeleteSaved={deleteSaved}
          onResult={(r: CourseOptions) => {
            setCurrent({ options: r.options, selected: 0, note: r.note, savedIds: r.options.map(() => undefined) });
            setShowResult(true);
          }}
        />
      </View>
      {showResult && current && (
        <ResultScreen
          options={current.options}
          note={current.note}
          selected={current.selected}
          isSaved={!!current.savedIds[current.selected]}
          log={saved.find((s) => s.id === current.savedIds[current.selected])?.log}
          onVisited={markVisited}
          onRate={rate}
          onMemo={(memo) => updateLog((log) => ({ ...log, memo }))}
          onSelect={(i) => setCurrent({ ...current, selected: i })}
          onChange={changeCourse}
          onSave={saveCourse}
          onBack={() => setShowResult(false)}
        />
      )}
    </SafeAreaProvider>
  );
}
