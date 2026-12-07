import type { Course, CourseRequest, Place, PlaceCategory, TravelEstimate } from '../../domain/types';

/** 다른 곳 고르기 리스트의 한 줄 */
export interface StopSuggestion {
  place: Place;
  score: number;
  /** 앞 일정에서 오는 이동 (맨 앞이면 없음) */
  travel?: TravelEstimate;
  /** 화면에 보여 줄 짧은 이유: 후기 · 도보 N분 · 취향 */
  reason: string;
}

/**
 * 코스 추천 엔진의 경계. 지금은 규칙 기반(RuleBasedRecommender)이고,
 * 나중에 LLM(예: Claude)으로 후보 선택·설명 문구를 맡기는 구현으로 바꿀 수 있다.
 * 이동시간 계산과 시간표 검증은 어느 구현이든 PlaceProvider·RouteProvider를 통해 한다.
 */
export interface CourseRecommender {
  recommend(request: CourseRequest): Promise<Course>;
  /**
   * 결과 코스의 index 자리(0 = 맨 앞, stops.length = 맨 뒤)에 일정을 하나 끼워 넣는다.
   * place를 주면 그곳을, 없으면 그 자리에 어울리는 곳을 추천해서 넣는다 (category를 주면 그 종류 중에서). 시간표는 다시 계산한다.
   */
  insertStop(course: Course, index: number, place?: Place, avoidIds?: string[], category?: PlaceCategory): Promise<Course>;
  /** index 자리에 넣을 만한 곳을 점수 순으로 (category로 종류를 좁힐 수 있음) */
  suggestStops(course: Course, index: number, options?: { category?: PlaceCategory; avoidIds?: string[]; limit?: number }): Promise<StopSuggestion[]>;
  /** 결과 코스에서 index번째 일정을 빼고 시간표를 다시 계산한다. */
  removeStop(course: Course, index: number): Promise<Course>;
  /** index번째 일정을 다른 곳으로 바꾼다 (place가 없으면 추천, category를 주면 그 종류 중에서) */
  replaceStop(course: Course, index: number, place?: Place, category?: PlaceCategory): Promise<Course>;
  /** index번째 일정의 도착 시각을 고정하거나(분), undefined로 고정을 푼다 */
  setStopTime(course: Course, index: number, minute: number | undefined): Promise<Course>;
}
