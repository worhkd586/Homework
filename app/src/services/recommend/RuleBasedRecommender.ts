import type {
  Course,
  TravelChoice,
  CourseLeg,
  CourseRequest,
  CourseStop,
  CourseWarning,
  LatLng,
  PinnedPlace,
  Place,
  PlaceCategory,
} from '../../domain/types';
import { CATEGORY_LABEL, formatMinute, getTimeSlot } from '../../domain/timeSlots';
import type { PlaceProvider, RouteProvider } from '../places/PlaceProvider';
import { defaultStayMinutes } from '../places/mockData';
import type { CourseRecommender, StopSuggestion } from './CourseRecommender';
import { prefScore } from '../../domain/prefs';
import { MAX_WALK_METERS } from '../places/geo';
import { cuisineOf, dateFit, isChain, samePlaceFamily, trustedReviews } from './dateFit';

/** 시간 배분 단계에서 쓰는 이동시간 어림값 */
const TRAVEL_BUFFER = 15;
/** 체류시간을 줄일 수 있는 하한 (기본값 대비) */
const MIN_STAY_RATIO = 0.6;
/** 시간이 모자랄 때 먼저 빼는 가벼운 일정 */
const LIGHT: PlaceCategory[] = ['walk', 'shop'];
/** 대체 카테고리도 없을 때 마지막으로 찾아볼 카테고리 (늦은 시간에도 열려 있는 곳) */
const LAST_RESORT: PlaceCategory[] = ['walk', 'bar', 'cafe'];
/** 같은 카테고리 후보가 없을 때 대신 찾아볼 카테고리 */
const ALTERNATES: Partial<Record<PlaceCategory, PlaceCategory[]>> = {
  culture: ['activity', 'shop'],
  activity: ['culture', 'shop'],
  shop: ['walk', 'culture'],
  walk: ['shop', 'cafe'],
  cafe: ['walk'],
  bar: ['walk'],
};

export type Item =
  | { kind: 'pin'; pin: PinnedPlace }
  | { kind: 'fill'; category: PlaceCategory };

interface Planned {
  place: Place;
  pin?: PinnedPlace;
  reason: string;
}

const stayOf = (place: Place) => place.stayMinutes ?? defaultStayMinutes(place.category);
const itemStay = (item: Item) => (item.kind === 'pin' ? stayOf(item.pin.place) : defaultStayMinutes(item.category));
const minStay = (stay: number) => Math.round(stay * MIN_STAY_RATIO);

/** 데이트 로그에서 좋았던 곳 가산점 (후기 많은 곳과 비슷하게 겨룰 정도) */
const LIKED_BONUS = 18;

export const TRAVEL_WORD: Record<'walk' | 'transit' | 'car', string> = { walk: '도보', transit: '대중교통', car: '차' };

/** 요청의 이동 방법 (예전에 저장한 코스의 '걸어서만'도 걸어서로) */
export function travelChoice(request: CourseRequest): TravelChoice {
  return request.travel ?? (request.prefs?.walkOnly ? 'walk' : 'transit');
}

/** 걸어서 고르면 너무 먼 곳은 빼고, 이동 시간에 더 민감하게 */
const tooFarToWalk = (choice: TravelChoice, t: { distanceMeters: number } | undefined) => choice === 'walk' && !!t && t.distanceMeters > MAX_WALK_METERS;

export function isOpenDuring(place: Place, from: number, to: number): boolean {
  const open = place.openMinute;
  let close = place.closeMinute;
  if (close <= open) close += 1440;
  if (open === 0 && close >= 1440) return true;
  for (const shift of [0, 1440, -1440]) {
    if (from + shift >= open && to + shift <= close) return true;
  }
  return false;
}

/**
 * 이동 감점: 15분까지는 분당 0.8점(걸어서면 1.5점), 그보다 멀면 분당 2점씩 더.
 * 인기 차이 조금 때문에 20~30분씩 왔다 갔다 하는 코스가 되지 않게 (차로 다니면 덜 민감하게).
 */
export function travelCost(minutes: number, mode: TravelChoice): number {
  const base = minutes * (mode === 'walk' ? 1.5 : 0.8);
  return mode === 'car' ? base : base + Math.max(0, minutes - 15) * 2;
}

export class RuleBasedRecommender implements CourseRecommender {
  constructor(
    private readonly places: PlaceProvider,
    private readonly routes: RouteProvider,
  ) {}

  async recommend(request: CourseRequest): Promise<Course> {
    const slot = getTimeSlot(request.slotId);
    const regions = await this.places.listRegions();
    const region = regions.find((r) => r.id === request.regionId);
    if (!region) throw new Error(`unknown region: ${request.regionId}`);
    const candidates = await this.places.listPlaces(region.id);
    const warnings: CourseWarning[] = [];
    const mode = travelChoice(request);

    for (const pin of request.pins) {
      if (pin.place.regionId !== region.id) {
        const other = regions.find((r) => r.id === pin.place.regionId);
        warnings.push({
          kind: 'outside-region',
          message: `‘${pin.place.name}’은(는) ${other?.name ?? '다른 지역'}에 있어요. 코스 범위를 ${other?.name ?? '그 지역'}까지 넓혀서 짰어요.`,
        });
      }
    }

    // 1) 시간대 흐름(식사 → 카페 → …)을 뼈대로, 꼭 갈 곳이 같은 카테고리 자리를 대신 차지한다.
    const fixedPins = request.pins
      .filter((p) => p.fixedMinute !== undefined)
      .sort((a, b) => a.fixedMinute! - b.fixedMinute!);
    const freePins = request.pins.filter((p) => p.fixedMinute === undefined);

    const flow = [...(request.flow ?? slot.flow)];
    const consume = (category: PlaceCategory) => {
      const i = flow.indexOf(category);
      if (i >= 0) flow[i] = 'consumed' as PlaceCategory;
      return i;
    };
    fixedPins.forEach((p) => consume(p.place.category));
    const freeAt = new Map<number, PinnedPlace>();
    const extraFree: PinnedPlace[] = [];
    for (const p of freePins) {
      const i = consume(p.place.category);
      if (i >= 0) freeAt.set(i, p);
      else extraFree.push(p);
    }
    let items: Item[] = [];
    flow.forEach((category, i) => {
      const pin = freeAt.get(i);
      if (pin) items.push({ kind: 'pin', pin });
      else if (category !== ('consumed' as PlaceCategory)) items.push({ kind: 'fill', category });
    });
    // 흐름에 자리가 없는 꼭 갈 곳은 중간에 끼워 넣는다 (동선은 아래에서 다시 맞춘다)
    for (const p of extraFree) items.splice(Math.ceil(items.length / 2), 0, { kind: 'pin', pin: p });

    // 2) 시간 고정 핀을 기준으로 구간을 나누고, 구간마다 들어갈 만큼 배분한다.
    let segments = distribute(items, fixedPins, request.startMinute, request.endMinute);
    // 하고 싶다고 고른 종류(예: 산책)는 가벼운 일정이어도 먼저 빼지 않는다
    const wishedCats = new Set((request.wishes ?? []).map((w) => w.category));
    const isLight = (it: Item) => it.kind === 'fill' && LIGHT.includes(it.category) && !wishedCats.has(it.category);
    for (;;) {
      const pinOverflow = segments.overflow.some((it) => it.kind === 'pin');
      const mainOverflow = segments.overflow.some((it) => it.kind === 'fill' && !LIGHT.includes(it.category));
      // 꼭 갈 곳이 넘치면 채움 일정을, 식사·카페 같은 주요 일정이 넘치면 산책·쇼핑을 먼저 뺀다
      let drop = -1;
      if (pinOverflow || mainOverflow) drop = items.findLastIndex(isLight);
      if (drop < 0 && pinOverflow) drop = items.findLastIndex((it) => it.kind === 'fill' && !wishedCats.has(it.category) && it.category !== 'restaurant');
      if (drop < 0 && pinOverflow) drop = items.findLastIndex((it) => it.kind === 'fill' && !wishedCats.has(it.category));
      if (drop < 0 && pinOverflow) drop = items.map((it) => it.kind).lastIndexOf('fill');
      if (drop < 0) break;
      const gone = items[drop];
      if (pinOverflow && gone.kind === 'fill' && gone.category === 'restaurant' && !warnings.some((w) => w.kind === 'dropped')) {
        warnings.push({ kind: 'dropped', message: '식사 자리가 빠졌어요. 꼭 갈 곳을 하나 빼거나 시간을 늘려 보세요.' });
      }
      items = items.filter((_, i) => i !== drop);
      segments = distribute(items, fixedPins, request.startMinute, request.endMinute);
    }
    for (const it of segments.overflow) {
      if (it.kind === 'pin') {
        // 핀은 버리지 않는다: 마지막 구간 끝에 붙이고 시간표 단계에서 경고한다.
        segments.buckets[segments.buckets.length - 1].push(it);
      }
    }

    // 꼭 갈 곳이 여러 개면, 구간마다 영업시간·식사 시각·동선이 가장 자연스러운 순서로 다시 놓는다.
    const pinTravel = new Map<string, number>();
    const located = request.pins.map((p) => p.place);
    for (const a of located)
      for (const b of located)
        if (a.id !== b.id) pinTravel.set(`${a.id}>${b.id}`, (await this.routes.estimateTravel(a.location, b.location, mode)).minutes);
    const sequence: Item[] = [];
    segments.buckets.forEach((bucket, i) => {
      const from = i === 0 ? request.startMinute : fixedPins[i - 1].fixedMinute! + stayOf(fixedPins[i - 1].place);
      const to = i < fixedPins.length ? fixedPins[i].fixedMinute! : request.endMinute;
      const before = i === 0 ? undefined : fixedPins[i - 1].place;
      const after = i < fixedPins.length ? fixedPins[i].place : undefined;
      if (bucket.some((it) => it.kind === 'pin')) bucket = bestOrder(bucket, from, to, before, after, pinTravel);
      sequence.push(...bucket);
      if (i < fixedPins.length) sequence.push({ kind: 'pin', pin: fixedPins[i] });
    });

    // 3) 빈 자리에 실제 장소를 고른다: 평점·취향은 높게, 앞뒤 이동시간은 짧게.
    const used = new Set<string>(request.pins.map((p) => p.place.id));
    const excluded = new Set([...(request.excludePlaceIds ?? []), ...(request.disliked ?? [])]);
    const liked = new Set(request.liked ?? []);
    const avoided = new Set(request.avoidPlaceIds ?? []);
    const planned: Planned[] = [];
    let clock = request.startMinute;
    let prevLoc: LatLng = sequence[0]?.kind === 'pin' ? sequence[0].pin.place.location : region.center;

    for (let i = 0; i < sequence.length; i++) {
      const item = sequence[i];
      if (item.kind === 'pin') {
        const { pin } = item;
        if (planned.length) clock += (await this.routes.estimateTravel(prevLoc, pin.place.location, mode)).minutes;
        if (pin.fixedMinute !== undefined) clock = Math.max(clock, pin.fixedMinute);
        planned.push({
          place: pin.place,
          pin,
          reason:
            pin.fixedMinute !== undefined
              ? `${formatMinute(pin.fixedMinute)}에 맞춰 고정한 꼭 갈 곳`
              : '꼭 갈 곳 · 동선에 맞춰 순서를 정했어요',
        });
        clock += stayOf(pin.place);
        prevLoc = pin.place.location;
        continue;
      }

      const nextPin = sequence.slice(i + 1).find((it): it is Extract<Item, { kind: 'pin' }> => it.kind === 'pin');
      const stay = defaultStayMinutes(item.category);
      let best: { place: Place; score: number; travel: number; mode: string; tier: number } | undefined;
      const usedCats = new Set(planned.map((p) => p.place.category));
      // 원하는 주제 자리는 그 종류 먼저. 그냥 채우는 자리는 비슷한 종류(예: 놀거리 ↔ 전시)와 함께 겨뤄서
      // 그 종류의 후보가 시원찮으면(후기 적은 동네 체험 등) 더 좋은 다른 종류를 쓴다.
      const wished = (request.wishes ?? []).some((w) => w.category === item.category);
      const alternates = ALTERNATES[item.category] ?? [];
      const DOING: PlaceCategory[] = ['culture', 'activity', 'shop', 'walk'];
      const flexible = !wished && DOING.includes(item.category);
      // 뒤에 나올 자리의 종류와는 겨루지 않는다 (같은 종류가 두 번 나오지 않게)
      const later = new Set(sequence.slice(i + 1).flatMap((it) => (it.kind === 'fill' ? [it.category] : [])));
      const tiers = flexible
        ? [[item.category, ...alternates.filter((c) => DOING.includes(c) && !later.has(c))], LAST_RESORT] : [[item.category], alternates, LAST_RESORT];
      const flat = tiers.flatMap((tier, t) => tier.map((category) => ({ category, t })));
      for (const { category, t } of flat) {
        if (best && best.tier < t) break;
        // 대신 채울 때는 이미 코스에 있는 종류는 피한다 (카페 두 번, 산책 두 번 같은 반복)
        if (category !== item.category && usedCats.has(category)) continue;
        const alternatePenalty = category === item.category ? 0 : 25;
        let pool = candidates.filter(
          (p) => p.category === category && !used.has(p.id) && !excluded.has(p.id) && !planned.some((q) => samePlaceFamily(p, q.place)),
        );
        // 고른 주제 자리면 주제에 맞는 곳만. 정말 없을 때만 마지막 대안(산책·술·카페)으로 채운다.
        const match = (request.wishes ?? []).filter((w) => w.category === item.category && w.match.length).flatMap((w) => w.match);
        if (match.length) {
          const strict = pool.filter((p) => matchesTheme(p, match));
          if (strict.length || !LAST_RESORT.includes(category) || category === item.category) pool = strict;
        }
        // 체인점은 다른 곳이 하나도 없을 때만
        if (pool.some((p) => !isChain(p))) pool = pool.filter((p) => !isChain(p));
        // 같은 메뉴는 한 코스에 한 번만 (점심 통닭 → 저녁 또 통닭 같은 것)
        const eaten = new Set(planned.map((q) => cuisineOf(q.place)).filter(Boolean));
        if (eaten.size && pool.some((p) => !eaten.has(cuisineOf(p)))) pool = pool.filter((p) => !eaten.has(cuisineOf(p)));
        for (const place of pool) {
          const toHere = await this.routes.estimateTravel(prevLoc, place.location, mode);
          if (planned.length && tooFarToWalk(mode, toHere)) continue;
          const arrive = clock + (planned.length ? toHere.minutes : 0);
          if (!isOpenDuring(place, arrive, arrive + minStay(stay))) continue;
          const toNext = nextPin ? (await this.routes.estimateTravel(place.location, nextPin.pin.place.location, mode)).minutes : 0;
          const prefHits = place.tags.filter((t) => request.preferences.includes(t)).length + (matchesKeyword(place, request.keywords) ? 2 : 0);
          const score =
            popularityPoints(place) +
            (isFlagship(place) ? 25 : 0) +
            prefHits * 8 +
            prefScore(place, request.prefs).score +
            dateFit(place, request.prefs).score +
            (liked.has(place.id) ? LIKED_BONUS : 0) -
            travelCost(toHere.minutes, mode) -
            toNext * 0.4 -
            alternatePenalty -
            (avoided.has(place.id) ? 40 : 0);
          if (!best || score > best.score) best = { place, score, travel: toHere.minutes, mode: toHere.mode, tier: t };
        }
      }
      if (!best) {
        warnings.push({
          kind: 'unfilled',
          message: `${formatMinute(clock)}쯤 열려 있는 ${CATEGORY_LABEL[item.category]} 장소를 찾지 못해 건너뛰었어요.`,
        });
        continue;
      }
      used.add(best.place.id);
      const prefs = best.place.tags.filter((t) => request.preferences.includes(t));
      const label = popularityLabel(best.place);
      const parts = [label === CATEGORY_LABEL[best.place.category] ? label : `${CATEGORY_LABEL[best.place.category]} · ${label}`];
      if (liked.has(best.place.id)) parts.push('💜 전에 좋았던 곳');
      if (isFlagship(best.place)) parts.push('대표 명소');
      else parts.push(...dateFit(best.place, request.prefs).reasons);
      if (prefs.length) parts.push(prefs.map((t) => `‘${t}’`).join(' ') + ' 취향');
      parts.push(...prefScore(best.place, request.prefs).reasons);
      planned.push({ place: best.place, reason: parts.join(' · ') });
      clock += (planned.length > 1 ? best.travel : 0) + stay;
      prevLoc = best.place.location;
    }

    // 4) 실제 이동시간으로 시간표를 확정하고 충돌을 알린다.
    //    30분 단위로 맞추다 끝 시각을 넘기면, 꼭 갈 곳이 아닌 일정을 (산책·쇼핑 먼저) 하나씩 뺀다.
    let legs: CourseLeg[] = [];
    let stops: CourseStop[] = [];
    let scheduleWarnings: CourseWarning[] = [];
    for (;;) {
      legs = [];
      for (let i = 1; i < planned.length; i++) {
        legs.push({
          fromPlaceId: planned[i - 1].place.id,
          toPlaceId: planned[i].place.id,
          travel: await this.routes.estimateTravel(planned[i - 1].place.location, planned[i].place.location, mode),
        });
      }
      scheduleWarnings = [];
      stops = schedule(planned, legs, request, scheduleWarnings);
      const overEnd = stops.length > 0 && stops[stops.length - 1].leaveMinute > request.endMinute;
      // 시간 고정 일정 앞이 꽉 차서 제시각에 못 가면, 그 앞 구간에서 하나 뺀다
      const late = stops.findIndex((s, i) => i > 0 && s.fixedTime && stops[i - 1].leaveMinute + legs[i - 1].travel.minutes > s.arriveMinute);
      if (!overEnd && late < 0) break;
      const upTo = late >= 0 ? late : planned.length;
      let from = 0;
      if (late >= 0) for (let i = late - 1; i >= 0; i--) if (planned[i].pin?.fixedMinute !== undefined) { from = i + 1; break; }
      const inRange = (i: number) => i >= from && i < upTo;
      const droppable = (p: Planned, i: number) => inRange(i) && !p.pin && !wishedCats.has(p.place.category);
      let drop = planned.findLastIndex((p, i) => droppable(p, i) && LIGHT.includes(p.place.category));
      if (drop < 0) drop = planned.findLastIndex(droppable);
      if (drop < 0) drop = planned.findLastIndex((p, i) => inRange(i) && !p.pin);
      if (drop < 0) break;
      planned.splice(drop, 1);
    }
    warnings.push(...scheduleWarnings);

    return {
      title: request.title ?? `${region.name} ${slot.label} 코스`,
      request,
      stops,
      legs,
      warnings,
      totalTravelMinutes: legs.reduce((sum, l) => sum + l.travel.minutes, 0),
    };
  }

  /**
   * index 자리에 넣을 만한 곳을 점수 순으로 (다른 곳 고르기 리스트용).
   * 영업 중이고, 앞뒤 이동이 짧고, 인기 많고, 취향에 맞고, 코스에 없던 종류면 높게.
   */
  async suggestStops(
    course: Course,
    index: number,
    options: { category?: PlaceCategory; avoidIds?: string[]; limit?: number } = {},
  ): Promise<StopSuggestion[]> {
    const request = course.request;
    const planned = toPlanned(course);
    const at = Math.max(0, Math.min(index, planned.length));
    const prev = planned[at - 1];
    const next = planned[at];
    const candidates = await this.places.listPlaces(request.regionId);
    const used = new Set([...planned.map((p) => p.place.id), ...(options.avoidIds ?? []), ...(request.disliked ?? [])]);
    const liked = new Set(request.liked ?? []);
    const usedCategories = new Set(planned.map((p) => p.place.category));
    const prevStop = course.stops[at - 1];
    const clock = prevStop ? prevStop.leaveMinute : request.startMinute;
    const mode = travelChoice(request);
    const out: StopSuggestion[] = [];
    for (const candidate of candidates) {
      if (used.has(candidate.id)) continue;
      if (options.category && candidate.category !== options.category) continue;
      const toHere = prev ? await this.routes.estimateTravel(prev.place.location, candidate.location, mode) : undefined;
      if (tooFarToWalk(mode, toHere)) continue;
      const arrive = clock + (toHere?.minutes ?? 0);
      if (!isOpenDuring(candidate, arrive, arrive + minStay(stayOf(candidate)))) continue;
      const toNext = next ? (await this.routes.estimateTravel(candidate.location, next.place.location, mode)).minutes : 0;
      const pref = prefScore(candidate, request.prefs);
      const fit = dateFit(candidate, request.prefs);
      const wished = matchesKeyword(candidate, request.keywords);
      const score =
        popularityPoints(candidate) +
        (isFlagship(candidate) ? 25 : 0) +
        (usedCategories.has(candidate.category) ? 0 : 10) +
        (wished ? 16 : 0) +
        (liked.has(candidate.id) ? LIKED_BONUS : 0) +
        pref.score +
        fit.score -
        travelCost(toHere?.minutes ?? 0, mode) -
        toNext * 0.8;
      const why: string[] = [];
      if (toHere) why.push(`${TRAVEL_WORD[toHere.mode]} ${toHere.minutes}분`);
      if (liked.has(candidate.id)) why.push('💜 전에 좋았던 곳');
      if (isFlagship(candidate)) why.push('대표 명소');
      else why.push(...fit.reasons);
      if (wished) why.push('하고 싶은 것');
      why.push(...pref.reasons);
      out.push({ place: candidate, score, travel: toHere, reason: why.join(' · ') });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, options.limit ?? 30);
  }

  async insertStop(course: Course, index: number, place?: Place, avoidIds: string[] = [], category?: PlaceCategory): Promise<Course> {
    const planned = toPlanned(course);
    const at = Math.max(0, Math.min(index, planned.length));
    if (place) {
      planned.splice(at, 0, { place, pin: { place }, reason: '직접 추가한 곳' });
    } else {
      // 알아서 골라줘: 종류를 골랐으면 그 종류 안에서만 고른다
      const [best] = await this.suggestStops(course, at, { avoidIds, category, limit: 1 });
      if (!best) {
        const what = category ? `${CATEGORY_LABEL[category]} 장소` : '추천 장소';
        return { ...course, warnings: [...course.warnings, { kind: 'unfilled', message: `그 시간에 열려 있는 ${what}를 찾지 못했어요.` }] };
      }
      planned.splice(at, 0, { place: best.place, reason: `추천 · ${CATEGORY_LABEL[best.place.category]} · ${best.reason}` });
    }
    return this.reschedule(course, planned);
  }

  async removeStop(course: Course, index: number): Promise<Course> {
    const planned = toPlanned(course).filter((_, i) => i !== index);
    return this.reschedule(course, planned);
  }

  async replaceStop(course: Course, index: number, place?: Place, category?: PlaceCategory): Promise<Course> {
    const without = await this.removeStop(course, index);
    const replaced = await this.insertStop(without, index, place, course.stops[index] ? [course.stops[index].place.id] : [], category);
    // 바꾼 자리가 원래 시간 고정이었다면 같은 시각을 유지한다
    const old = course.stops[index];
    return old?.fixedTime ? this.setStopTime(replaced, index, old.arriveMinute) : replaced;
  }

  async setStopTime(course: Course, index: number, minute: number | undefined): Promise<Course> {
    const planned = toPlanned(course);
    const target = planned[index];
    if (!target) return course;
    if (minute === undefined) {
      // 시간 고정만 풀고, 꼭 갈 곳/직접 추가 여부는 그대로
      target.pin = target.pin ? { place: target.place } : undefined;
    } else {
      target.pin = { place: target.place, fixedMinute: minute };
      // 시간을 고정하면 순서도 그 시각에 맞춘다
      planned.splice(index, 1);
      let at = planned.findIndex((p, i) => {
        const stop = course.stops.filter((_, j) => j !== index)[i];
        return (p.pin?.fixedMinute ?? stop.arriveMinute) >= minute;
      });
      if (at < 0) at = planned.length;
      planned.splice(at, 0, target);
    }
    return this.reschedule(course, planned);
  }

  /** 정해진 순서 그대로 이동시간을 다시 재고 30분 단위 시간표를 다시 짠다 */
  private async reschedule(course: Course, planned: Planned[]): Promise<Course> {
    const legs: CourseLeg[] = [];
    for (let i = 1; i < planned.length; i++) {
      legs.push({
        fromPlaceId: planned[i - 1].place.id,
        toPlaceId: planned[i].place.id,
        travel: await this.routes.estimateTravel(planned[i - 1].place.location, planned[i].place.location, travelChoice(course.request)),
      });
    }
    const keptIds = new Set(planned.map((p) => p.place.id));
    const warnings: CourseWarning[] = course.warnings.filter(
      (w) => w.kind === 'outside-region' && course.request.pins.some((p) => keptIds.has(p.place.id) && w.message.includes(p.place.name)),
    );
    const stops = schedule(planned, legs, course.request, warnings);
    return { ...course, stops, legs, warnings, totalTravelMinutes: legs.reduce((sum, l) => sum + l.travel.minutes, 0) };
  }
}

/** 누구나 아는 대표 명소: 같은 조건이면 먼저 고른다 */
const FLAGSHIPS = [
  '국립중앙박물관', '리움', '리움미술관', '국립현대미술관', '서울시립미술관', '석파정', '서울미술관', '아모레퍼시픽미술관', '대림미술관', '디뮤지엄',
  '그라운드시소', '롯데뮤지엄', '예술의전당', '동대문디자인플라자', '국립민속박물관', '국립고궁박물관', '서울역사박물관', '국립한글박물관',
  '전쟁기념관', '호암미술관', '송은', '아라리오뮤지엄', '경기도미술관', '백남준아트센터', '수원시립미술관', '뮤지엄산', '박서보',
  '롯데월드', '에버랜드', '서울랜드', '아쿠아리움', '서울스카이', 'N서울타워', '서울대공원', '석촌호수', '서울숲', '한강공원', '경복궁',
  '창덕궁', '덕수궁', '화성행궁', '헤이리', '두물머리', '스타필드', '더현대',
];

/** 대표 명소 자체만 (이름이 같거나 '이름 + 띄어쓰기 + 부분'). '○○ 여의도점' 같은 지점 가게나 '경복궁블랙'처럼 이름만 빌린 곳은 아님 */
export function isFlagship(place: Place): boolean {
  const name = place.name.trim();
  if (/점$/.test(name)) return false;
  return FLAGSHIPS.some((f) => name === f || name.startsWith(`${f} `) || (f.length >= 4 && name.startsWith(f) && name.length <= f.length + 3));
}

/** 이름이나 분류(태그)에 주제 말이 들어가는지 */
export function matchesTheme(place: Place, words: string[]): boolean {
  const text = `${place.name} ${place.tags.join(' ')}`.toLowerCase();
  return words.some((w) => text.includes(w.toLowerCase()));
}

/**
 * 추천 점수에서 인기 몫.
 * - 후기(블로그 글)가 10배 많을 때마다 20점: 후기 300개 ≈ 120점, 3천 개 ≈ 140점, 3만 개 ≈ 160점
 * - 요즘 인기: 최신 글 50개 중 최근 3개월 글 하나당 0.8점 (최대 40점). 오래된 유명 가게보다 지금 사람들이 가는 곳
 * 후기 수가 없는 예시 데이터는 별점 × 20
 */
export function popularityPoints(place: Place): number {
  const reviews = trustedReviews(place);
  if (reviews === undefined) return place.rating * 20;
  return 70 + Math.log10(reviews + 1) * 20 + (place.recentCount ?? 0) * 0.8 + buzzPoints(place) + ribbonPoints(place);
}

/** 블루리본이 언급된 글에 자주 나오는 밥집·카페·술집 (2개 ≈ 16점, 최대 30점). 선정 여부를 확인한 건 아니라 가산점만 */
export function ribbonPoints(place: Place): number {
  const n = place.ribbon ?? 0;
  if (n < 2 || !['restaurant', 'cafe', 'bar'].includes(place.category)) return 0;
  return Math.min(30, Math.log2(n + 1) * 10);
}

/** 해시태그 핫플 점수: 동네 데이트·핫플 글에 많이 나올수록 (2개 ≈ 16점, 8개 ≈ 32점, 최대 40점) */
export function buzzPoints(place: Place): number {
  const n = place.buzz ?? 0;
  return n >= 2 ? Math.min(40, Math.log2(n + 1) * 10) : 0;
}

const shortCount = (n: number) =>
  (n >= 10000 ? `${(n / 10000).toFixed(n >= 100000 ? 0 : 1)}만` : n >= 1000 ? `${(n / 1000).toFixed(1)}천` : String(n)).replace('.0', '');

/**
 * 화면에 보일 인기 표시: '후기 1.2만' (후기 수를 모르면 별점).
 * 최근 글 수는 인기 있는 곳 대부분이 최대치(50)라 표시하지 않고 점수에만 쓴다 (요즘 글이 뜸한 곳이 밀린다).
 */
export function popularityLabel(place: Place): string {
  const tag = [
    (place.buzz ?? 0) >= 2 ? `#${place.buzzTag} 핫플 글 ${place.buzz}` : '',
    ribbonPoints(place) > 0 ? `블루리본 언급 글 ${place.ribbon}` : '',
  ].filter(Boolean).join(' · ');
  if (place.reviewCount === undefined) return [place.pick ? '데이트 명소' : `★${place.rating.toFixed(1)}`, tag].filter(Boolean).join(' · ');
  // 이름이 흔해서 부풀려진 수는 그대로 보여 주지 않는다 (예: '요즘' 39만)
  const trusted = trustedReviews(place) ?? place.reviewCount;
  const count = trusted < place.reviewCount ? '' : `후기 ${shortCount(place.reviewCount)}`;
  return [count, tag].filter(Boolean).join(' · ') || CATEGORY_LABEL[place.category];
}

function matchesKeyword(place: Place, keywords: string[] | undefined): boolean {
  if (!keywords?.length) return false;
  const text = `${place.name} ${place.description} ${place.tags.join(' ')}`.toLowerCase();
  return keywords.some((k) => k && text.includes(k.toLowerCase()));
}

function toPlanned(course: Course): Planned[] {
  return course.stops.map((s) => ({
    place: s.place,
    pin: s.pinned ? { place: s.place, fixedMinute: s.fixedTime ? s.arriveMinute : undefined } : undefined,
    reason: s.reason,
  }));
}

function distribute(items: Item[], fixedPins: PinnedPlace[], start: number, end: number) {
  const bounds: Array<[number, number]> = [];
  let from = start;
  for (const pin of fixedPins) {
    bounds.push([from, pin.fixedMinute! - TRAVEL_BUFFER]);
    from = pin.fixedMinute! + stayOf(pin.place) + TRAVEL_BUFFER;
  }
  bounds.push([from, end]);

  const buckets: Item[][] = bounds.map(() => []);
  const overflow: Item[] = [];
  let b = 0;
  let cursor = bounds[0][0];
  for (const item of items) {
    const need = minStay(itemStay(item));
    while (b < bounds.length && cursor + need > bounds[b][1]) {
      b++;
      if (b < bounds.length) cursor = bounds[b][0];
    }
    if (b >= bounds.length) {
      overflow.push(item);
      continue;
    }
    buckets[b].push(item);
    cursor += itemStay(item) + TRAVEL_BUFFER;
  }
  return { buckets, overflow };
}

const MEAL_TIMES: Array<[number, number]> = [
  [11 * 60, 13 * 60 + 30],
  [17 * 60, 20 * 60],
];

/**
 * 한 구간(시간 고정 일정 사이) 안의 일정 순서를 고른다. 꼭 갈 곳이 여럿일 때만 쓴다.
 * 가능한 순서를 모두 따져서 (8개까지) 다음이 가장 적은 순서를 쓴다:
 * 문 닫은 시각에 도착, 식사 시각이 아닌 식사, 18시 전 술, 늦은 전시·체험, 같은 종류 연달아,
 * 꼭 갈 곳 사이 이동시간, 구간 끝을 넘기는 시간, 원래 흐름에서 많이 벗어나는 것.
 */
export function bestOrder(
  items: Item[],
  from: number,
  to: number,
  before: Place | undefined,
  after: Place | undefined,
  travel: Map<string, number>,
): Item[] {
  if (items.length < 2 || items.length > 8) return items;
  const placeOf = (it: Item) => (it.kind === 'pin' ? it.pin.place : undefined);
  const categoryOf = (it: Item) => (it.kind === 'pin' ? it.pin.place.category : it.category);
  const hop = (a: Place | undefined, b: Place | undefined) => (a && b ? (travel.get(`${a.id}>${b.id}`) ?? TRAVEL_BUFFER) : TRAVEL_BUFFER);
  const cost = (order: number[]) => {
    let total = 0;
    let clock = from;
    let prev: Place | undefined = before;
    let prevCat: PlaceCategory | undefined = before?.category;
    order.forEach((idx, pos) => {
      const it = items[idx];
      const place = placeOf(it);
      const cat = categoryOf(it);
      const move = prev || pos > 0 ? hop(prev, place) : 0;
      if (prev && place) total += move * 0.6;
      clock += move;
      const stay = itemStay(it);
      if (place && !isOpenDuring(place, clock, clock + minStay(stay)) && place.openMinute > clock && place.openMinute - clock <= 120) {
        total += (place.openMinute - clock) * 0.3; // 기다리는 시간은 조금만 감점
        clock = place.openMinute;
      }
      if (place && !isOpenDuring(place, clock, clock + minStay(stay))) total += 100;
      if (cat === 'restaurant' && !MEAL_TIMES.some(([a, b]) => clock >= a && clock <= b)) total += 30;
      if (cat === 'bar' && clock < 18 * 60) total += 40;
      if ((cat === 'culture' || cat === 'activity') && clock > 18 * 60) total += 10;
      if (prevCat === cat) total += 20;
      total += Math.abs(idx - pos) * 2;
      clock += stay;
      prev = place;
      prevCat = cat;
    });
    clock += after ? hop(prev, after) : 0;
    total += Math.max(0, clock - to) * 2;
    return total;
  };
  let best = items.map((_, i) => i);
  let bestCost = cost(best);
  const permute = (rest: number[], acc: number[]) => {
    if (!rest.length) {
      const c = cost(acc);
      if (c < bestCost) [best, bestCost] = [[...acc], c];
      return;
    }
    rest.forEach((x, i) => permute([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, x]));
  };
  permute(best, []);
  return best.map((i) => items[i]);
}

/** 시간표는 30분 단위(:00 / :30)로 맞춘다 */
const STEP = 30;
const ceilStep = (m: number) => Math.ceil(m / STEP) * STEP;
const floorStep = (m: number) => Math.floor(m / STEP) * STEP;
const roundStep = (m: number) => Math.max(STEP, Math.round(m / STEP) * STEP);

function schedule(planned: Planned[], legs: CourseLeg[], req: CourseRequest, warnings: CourseWarning[]): CourseStop[] {
  const stops: CourseStop[] = [];
  let cursor = ceilStep(req.startMinute);
  for (let i = 0; i < planned.length; i++) {
    const { place, pin, reason } = planned[i];
    const travelIn = i > 0 ? legs[i - 1].travel.minutes : 0;
    const earliest = cursor + travelIn;
    let arrive = ceilStep(earliest);
    const fixed = pin?.fixedMinute;
    if (fixed !== undefined) {
      if (i > 0 && earliest > fixed) {
        const prev = planned[i - 1].place;
        warnings.push({
          kind: 'tight',
          message: `${prev.name} → ${place.name} 이동이 ${travelIn}분이라 ${formatMinute(fixed)} 도착이 빠듯해요. ${place.name}을(를) ${formatMinute(ceilStep(earliest))}로 미룰까요?`,
        });
      }
      arrive = fixed;
    } else if (pin && !isOpenDuring(place, arrive, arrive + minStay(stayOf(place)))) {
      // 꼭 갈 곳이 아직 안 열었으면 (예: 18시에 여는 바) 여는 시각까지 기다렸다 간다 (2시간 안쪽이면)
      const opens = ceilStep(place.openMinute);
      if (opens > arrive && opens - arrive <= 120) arrive = opens;
    }

    let stay = roundStep(stayOf(place));
    // 다음이 시간 고정이거나 마지막이면, 체류시간을 줄여서라도 맞춘다
    const nextFixed = planned[i + 1]?.pin?.fixedMinute;
    const limit = nextFixed !== undefined ? floorStep(nextFixed - legs[i].travel.minutes) : i === planned.length - 1 ? req.endMinute : undefined;
    if (limit !== undefined && fixed === undefined && arrive + stay > limit) {
      stay = Math.max(roundStep(minStay(stayOf(place))), floorStep(limit - arrive));
    }
    const leave = arrive + stay;
    if (i === planned.length - 1 && leave > req.endMinute) {
      warnings.push({
        kind: 'tight',
        message: `마지막 일정이 끝나는 시각(${formatMinute(leave)})이 원래 종료 시각 ${formatMinute(req.endMinute)}을(를) 넘어요.`,
      });
    }
    if (pin && !isOpenDuring(place, arrive, leave)) {
      warnings.push({
        kind: 'closed',
        message: `‘${place.name}’은(는) ${formatMinute(place.openMinute)}–${formatMinute(place.closeMinute)} 영업이라 ${formatMinute(arrive)} 방문 시간을 확인해 주세요.`,
      });
    }
    stops.push({ place, arriveMinute: arrive, leaveMinute: leave, pinned: !!pin, fixedTime: fixed !== undefined, slackMinutes: 0, reason });
    cursor = leave;
  }
  // 이동하고 남는 시간 = 여유
  for (let i = 0; i < stops.length - 1; i++) {
    stops[i].slackMinutes = Math.max(0, stops[i + 1].arriveMinute - stops[i].leaveMinute - legs[i].travel.minutes);
  }
  return stops;
}
