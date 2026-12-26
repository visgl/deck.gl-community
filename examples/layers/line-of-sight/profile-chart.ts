// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import type {LineOfSightResult} from '@deck.gl-community/layers/analysis';

const WIDTH = 360;
const HEIGHT = 130;
const MARGIN = {top: 22, right: 10, bottom: 20, left: 46};

/** Draws the terrain and the line of sight from the observer (left) to the target (right). */
export function renderProfile({status, distance, clearance, profile = []}: LineOfSightResult) {
  const points = profile.filter(point => point.elevation !== null);
  if (points.length < 2) return '';
  const heights = points.flatMap(point => [point.elevation!, point.lineHeight]);
  const [low, high] = [Math.min(...heights), Math.max(...heights)];
  const toX = (value: number) =>
    MARGIN.left + (value / distance) * (WIDTH - MARGIN.left - MARGIN.right);
  const toY = (value: number) =>
    HEIGHT -
    MARGIN.bottom -
    ((value - low) / Math.max(1, high - low)) * (HEIGHT - MARGIN.top - MARGIN.bottom);
  const toPath = (getHeight: (point: (typeof points)[number]) => number) =>
    points
      .map(point => `${toX(point.distance).toFixed(1)},${toY(getHeight(point)).toFixed(1)}`)
      .join(' L');
  const base = HEIGHT - MARGIN.bottom;
  const title = `${status[0].toUpperCase()}${status.slice(1)} · clearance ${clearance!.toFixed(0)} m`;
  return `<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${title}">
    <text x="${MARGIN.left}" y="14" class="title">${title}</text>
    <path class="terrain" d="M${toX(points[0].distance)},${base} L${toPath(point => point.elevation!)} L${toX(points[points.length - 1].distance)},${base} Z"/>
    <path class="line ${status}" d="M${toPath(point => point.lineHeight)}"/>
    <text x="${MARGIN.left - 5}" y="${MARGIN.top + 5}" text-anchor="end">${high.toFixed(0)} m</text>
    <text x="${MARGIN.left - 5}" y="${base}" text-anchor="end">${low.toFixed(0)} m</text>
    <text x="${MARGIN.left}" y="${HEIGHT - 6}">Observer</text>
    <text x="${WIDTH - MARGIN.right}" y="${HEIGHT - 6}" text-anchor="end">${(distance / 1000).toFixed(1)} km</text>
  </svg>`;
}
