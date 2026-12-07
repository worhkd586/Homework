import { describe, expect, it } from 'vitest';
import { boundsOf, project, regionOf } from './mapGeometry';

describe('map geometry', () => {
  it('widens a single point to about a neighbourhood', () => {
    const b = boundsOf([{ lat: 37.54, lng: 127.05 }])!;
    expect(b.maxLat - b.minLat).toBeCloseTo(0.01);
    expect(b.maxLng - b.minLng).toBeCloseTo(0.01);
  });

  it('fits all stops with a margin', () => {
    const r = regionOf([
      { lat: 37.5, lng: 127.0 },
      { lat: 37.6, lng: 127.1 },
    ])!;
    expect(r.latitude).toBeCloseTo(37.55);
    expect(r.longitude).toBeCloseTo(127.05);
    expect(r.latitudeDelta).toBeCloseTo(0.15);
  });

  it('puts north at the top and east at the right', () => {
    const b = boundsOf([
      { lat: 37.5, lng: 127.0 },
      { lat: 37.6, lng: 127.1 },
    ])!;
    const nw = project({ lat: 37.6, lng: 127.0 }, b, 300, 200, 20);
    const se = project({ lat: 37.5, lng: 127.1 }, b, 300, 200, 20);
    expect(nw).toEqual({ x: 20, y: 20 });
    expect(se.x).toBeCloseTo(280);
    expect(se.y).toBeCloseTo(180);
  });
});
