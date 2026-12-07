import { describe, expect, it } from 'vitest';
import type { Place, Region } from '../../domain/types';
import type { PlaceProvider } from '../places/PlaceProvider';
import { StraightLineRouteProvider } from '../places/StraightLineRouteProvider';
import { curate, isJunk } from '../places/KakaoPlaceProvider';
import { RuleBasedRecommender, popularityLabel, travelCost } from './RuleBasedRecommender';
import { cuisineOf, isGenericName, trustedReviews } from './dateFit';
import { fitFlowToRange } from './courseOptions';

const at = (dLat = 0, dLng = 0) => ({ lat: 37.55 + dLat, lng: 127.05 + dLng });
const place = (name: string, category: Place['category'], tags: string[], extra: Partial<Place> = {}): Place => ({
  id: name, name, regionId: 'r', category, location: at(), rating: 4, reviewCount: 1000, openMinute: 0, closeMinute: 1440, tags, description: '', ...extra,
});
const region: Region = { id: 'r', name: '테스트', tagline: '', center: at() };
const provider = (places: Place[]): PlaceProvider => ({
  name: 'test',
  listRegions: async () => [region],
  listPlaces: async () => places,
  searchPlaces: async () => [],
});

describe('부풀려진 후기 수 (흔한 낱말로 된 이름)', () => {
  it('treats one- or two-syllable names as generic', () => {
    expect(isGenericName(place('요즘', 'bar', ['술집', '와인바']))).toBe(true);
    expect(isGenericName(place('와', 'bar', ['술집']))).toBe(true);
    expect(isGenericName(place('소이연남', 'restaurant', ['태국음식']))).toBe(false);
    expect(isGenericName(place('효뜨', 'restaurant', ['베트남음식'], { pick: true }))).toBe(false);
  });

  it('trusts counts above the category cap less the bigger they get, unless the place is known', () => {
    const bar = (n: number, extra: Partial<Place> = {}) => trustedReviews(place('그리고그리고 바', 'bar', ['술집', '칵테일바'], { reviewCount: n, ...extra }))!;
    expect(bar(3000)).toBe(3000);
    expect(bar(28198)).toBeLessThan(3000);
    expect(bar(393597)).toBeLessThan(bar(28198));
    expect(bar(28198, { pick: true })).toBe(28198);
    expect(bar(28198, { buzz: 5 })).toBe(28198);
  });

  it('hides a count it does not trust', () => {
    const p = place('그리고그리고 바', 'bar', ['술집', '칵테일바'], { reviewCount: 28198 });
    expect(popularityLabel(p)).not.toContain('2.8만');
    expect(popularityLabel(place('소이연남', 'restaurant', ['태국음식'], { reviewCount: 3000 }))).toBe('후기 3천');
  });
});

describe('잡장소 빼기', () => {
  it('drops parking lots, adult bars, glasses shops and stadiums', () => {
    expect(isJunk(place('세운상가 공영주차장', 'activity', ['교통시설', '주차장']))).toBe(true);
    expect(isJunk(place('미술관', 'culture', ['술집', '유흥주점']))).toBe(true);
    const kept = curate([
      place('알로 아이파크몰 용산점', 'shop', ['패션', '패션잡화점', '안경,렌즈'], { reviewCount: 9000 }),
      place('수원종합운동장', 'activity', ['스포츠시설', '운동장', '종합운동장'], { reviewCount: 9000 }),
      place('성수수제화 홍보관', 'culture', ['문화시설', '전시관'], { reviewCount: 9000 }),
      place('이구홈 성수', 'shop', ['패션', '패션잡화점'], { reviewCount: 4000 }),
    ]).map((p) => p.name);
    expect(kept).toEqual(['이구홈 성수']);
  });
});

describe('코스 짜기', () => {
  it('does not serve the same dish twice in one course', async () => {
    const places = [
      place('A통닭', 'restaurant', ['한식', '치킨'], { reviewCount: 5000 }),
      place('B통닭', 'restaurant', ['한식', '치킨'], { reviewCount: 4000 }),
      place('C파스타', 'restaurant', ['양식', '이탈리안'], { reviewCount: 800 }),
      place('카페', 'cafe', ['카페'], { reviewCount: 2000, name: '바닐라하우스' }),
    ];
    expect(cuisineOf(places[0])).toBe('치킨');
    const rec = new RuleBasedRecommender(provider(places), new StraightLineRouteProvider());
    const course = await rec.recommend({ regionId: 'r', slotId: 'lunch', date: '2026-12-12', startMinute: 12 * 60, endMinute: 20 * 60, pins: [], preferences: [], flow: ['restaurant', 'cafe', 'restaurant'] });
    const meals = course.stops.filter((s) => s.place.category === 'restaurant').map((s) => s.place.name);
    expect(meals).toHaveLength(2);
    expect(meals).toContain('C파스타');
  });

  it('keeps the walk I asked for even when time is short', async () => {
    const places = [
      place('식당', 'restaurant', ['양식'], { name: '스케줄' }),
      place('카페', 'cafe', ['카페'], { name: '어니언' }),
      place('석촌호수', 'walk', ['호수']),
      place('롯데월드', 'activity', ['테마파크']),
      place('와인바', 'bar', ['와인바'], { name: '호수별' }),
    ];
    const rec = new RuleBasedRecommender(provider(places), new StraightLineRouteProvider());
    const course = await rec.recommend({
      regionId: 'r', slotId: 'afternoon', date: '2026-12-12', startMinute: 14 * 60, endMinute: 20 * 60, pins: [], preferences: [],
      flow: ['cafe', 'activity', 'restaurant', 'walk', 'bar'], wishes: [{ category: 'walk', match: [] }],
    });
    expect(course.stops.some((s) => s.place.category === 'walk')).toBe(true);
  });

  it('puts the drink last when there is time for the cafe first', () => {
    const flow = fitFlowToRange(['restaurant', 'bar', 'cafe'], 18 * 60, 23 * 60);
    expect(flow.indexOf('cafe')).toBeLessThan(flow.indexOf('bar'));
  });

  it('charges more per minute for long hops (except by car)', () => {
    expect(travelCost(10, 'transit')).toBeCloseTo(8);
    expect(travelCost(25, 'transit')).toBeGreaterThan(travelCost(10, 'transit') * 2.5 + 10);
    expect(travelCost(25, 'car')).toBeCloseTo(20);
  });
});
