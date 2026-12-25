// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {pointInPolygon} from '../edit-modes/cartesian-utils';
import type {Position, SimpleGeometry} from '../utils/geojson-types';

/** Approximate a press on selected geometry for synchronous gesture routing only. */
export function isNearGeometry(
  geometry: SimpleGeometry,
  screen: Position,
  radius: number,
  project: (position: Position) => Position,
  filled: boolean,
  stroked: boolean
): boolean {
  const [x, y] = screen;
  const nearPoint = (position: Position) => {
    const [px, py] = project(position);
    return Math.hypot(px - x, py - y) <= radius;
  };
  const nearPath = (points: Position[]) => {
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1];
      const dx = points[i][0] - ax;
      const dy = points[i][1] - ay;
      const t = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1);
      const u = Math.max(0, Math.min(1, t));
      if (Math.hypot(x - ax - u * dx, y - ay - u * dy) <= radius) return true;
    }
    return false;
  };
  const nearLine = (line: Position[]) => nearPath(line.map(project));
  const nearPolygon = (polygon: Position[][]) => {
    const rings = polygon.map(ring => ring.map(project));
    return (
      (stroked && rings.some(nearPath)) ||
      (filled &&
        rings.length > 0 &&
        pointInPolygon(screen, rings[0]) &&
        !rings.slice(1).some(ring => pointInPolygon(screen, ring)))
    );
  };
  switch (geometry.type) {
    case 'Point':
      return nearPoint(geometry.coordinates);
    case 'MultiPoint':
      return geometry.coordinates.some(nearPoint);
    case 'LineString':
      return nearLine(geometry.coordinates);
    case 'MultiLineString':
      return geometry.coordinates.some(nearLine);
    case 'Polygon':
      return nearPolygon(geometry.coordinates);
    case 'MultiPolygon':
      return geometry.coordinates.some(nearPolygon);
    default:
      return false;
  }
}
