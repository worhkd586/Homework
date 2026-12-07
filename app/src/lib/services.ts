import { Linking } from 'react-native';
import { createPlaceProvider, createRouteProvider } from '../services/places';
import { PlaceServiceError } from '../services/places/KakaoPlaceProvider';
import { RuleBasedRecommender } from '../services/recommend/RuleBasedRecommender';

export const placeProvider = createPlaceProvider();
export const recommender = new RuleBasedRecommender(placeProvider, createRouteProvider());

/** 결과 화면 맨 아래 안내: 지금 어떤 데이터를 쓰는지 */
export function dataSourceNote(): string {
  if (placeProvider.name.startsWith('kakao')) {
    return '장소 정보: 카카오맵. 영업시간은 가게마다 달라서 가기 전에 확인해 주세요. 이동시간은 거리로 어림한 값이에요.';
  }
  return '장소는 아직 목업 데이터예요. 카카오 장소 프록시를 연결하면 실제 장소로 바뀝니다.';
}

/** 장소를 못 불러왔을 때 사람이 읽을 안내 */
export function friendlyError(e: unknown): string {
  if (e instanceof PlaceServiceError) {
    if (e.kind === 'network') return '인터넷 연결이 없어요. 연결을 확인하고 다시 눌러 주세요.';
    if (e.kind === 'timeout') return '장소 정보를 불러오는 데 시간이 너무 걸려요. 잠시 뒤 다시 눌러 주세요.';
    return '장소 서버에 잠깐 문제가 있어요. 잠시 뒤 다시 눌러 주세요.';
  }
  return '코스를 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.';
}

/** 바깥 링크(카카오맵 등) 열기. 열 앱이 없거나 실패해도 앱이 멈추지 않게 */
export function openLink(url: string): void {
  Linking.openURL(url).catch(() => {});
}
