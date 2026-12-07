import type { PlaceProvider, RouteProvider } from './PlaceProvider';
import { MockPlaceProvider } from './MockPlaceProvider';
import { KakaoPlaceProvider } from './KakaoPlaceProvider';
import { StraightLineRouteProvider } from './StraightLineRouteProvider';

export type { PlaceProvider, RouteProvider } from './PlaceProvider';

/**
 * EXPO_PUBLIC_PLACES_PROXY_URL(프록시 주소)이 있으면 카카오 실제 장소, 없으면 목업.
 * 실제 데이터가 실패하면 목업(가짜 장소)으로 바꾸지 않고, 화면에서 "다시 시도" 안내를 보여 준다.
 * 출시된 앱에서 없는 가게를 진짜처럼 보여 주면 안 되니까. (프록시 주소는 비밀이 아님. 카카오 키는 프록시에만 있음)
 */
export function createPlaceProvider(): PlaceProvider {
  const proxy = process.env.EXPO_PUBLIC_PLACES_PROXY_URL;
  if (proxy) return new KakaoPlaceProvider(proxy);
  return new MockPlaceProvider();
}

/** 이동시간: 직선거리 추정 (무료, 쿼터 없음). 카카오모빌리티 길찾기는 별도 사용 신청이 필요해 아직 안 씀. */
export function createRouteProvider(): RouteProvider {
  return new StraightLineRouteProvider();
}
