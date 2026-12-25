// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {getFarmPosition} from './farm-data';

// Both farm layouts and the longest projected tree shadow.
const bounds = {min: [-55, -55, -1], max: [359, 401, 45]} as const;
export const FARM_GROUND = [
  getFarmPosition(bounds.min[0], bounds.min[1], -0.05),
  getFarmPosition(bounds.max[0], bounds.min[1], -0.05),
  getFarmPosition(bounds.max[0], bounds.max[1], -0.05),
  getFarmPosition(bounds.min[0], bounds.max[1], -0.05)
];
