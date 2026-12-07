import type { LatLng } from '../../domain/types';

/** 지도에 찍을 점 하나: 코스의 n번째 장소, 고를 수 있는 후보, 지금 고른 후보 */
export interface MapPin {
  id: string;
  location: LatLng;
  /** 동그라미 안 글자 (번호나 이모지) */
  label: string;
  tone: 'stop' | 'option' | 'selected';
  title?: string;
}

export interface Bounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

/** 점들을 모두 담는 범위. 점이 하나거나 너무 가까우면 동네 하나 정도(약 1km)로 넓힌다 */
export function boundsOf(points: LatLng[], minSpan = 0.01): Bounds | undefined {
  if (!points.length) return undefined;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of points) {
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
    minLng = Math.min(minLng, p.lng);
    maxLng = Math.max(maxLng, p.lng);
  }
  const padLat = Math.max(0, (minSpan - (maxLat - minLat)) / 2);
  const padLng = Math.max(0, (minSpan - (maxLng - minLng)) / 2);
  return { minLat: minLat - padLat, maxLat: maxLat + padLat, minLng: minLng - padLng, maxLng: maxLng + padLng };
}

/** react-native-maps의 region (가장자리에 여백 margin 비율만큼) */
export function regionOf(points: LatLng[], margin = 0.25) {
  const b = boundsOf(points);
  if (!b) return undefined;
  const latDelta = (b.maxLat - b.minLat) * (1 + margin * 2);
  const lngDelta = (b.maxLng - b.minLng) * (1 + margin * 2);
  return { latitude: (b.minLat + b.maxLat) / 2, longitude: (b.minLng + b.maxLng) / 2, latitudeDelta: latDelta, longitudeDelta: lngDelta };
}

/** 범위 안의 점을 width×height 상자 안 좌표로 (북쪽이 위, inset px 여백) */
export function project(p: LatLng, b: Bounds, width: number, height: number, inset = 24) {
  const w = Math.max(1, width - inset * 2);
  const h = Math.max(1, height - inset * 2);
  return {
    x: inset + ((p.lng - b.minLng) / (b.maxLng - b.minLng)) * w,
    y: inset + ((b.maxLat - p.lat) / (b.maxLat - b.minLat)) * h,
  };
}
