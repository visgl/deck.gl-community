// deck.gl-community
// SPDX-License-Identifier: MIT
// Copyright (c) vis.gl contributors

import {test, expect} from 'vitest';
import {GlobeViewport, WebMercatorViewport, OrthographicViewport} from '@deck.gl/core';
import {SliceExtension} from '@deck.gl-community/layers/extensions';
import {
  getGlobeEastNorthUp,
  getSliceModuleProps
} from '../../../src/extensions/slice-extension/slice-extension';
import {PointCloudLayer, ScatterplotLayer, SolidPolygonLayer} from '@deck.gl/layers';
import {Field, FixedSizeList, Float32, makeData, makeVector, Table} from 'apache-arrow';
import {testLayer} from '@deck.gl/test-utils/vitest';

// biome-ignore lint/suspicious/noExplicitAny: the layer prop types do not list extension props
type LayerTestCase = any;

const mapViewport = new WebMercatorViewport({
  width: 800,
  height: 600,
  longitude: -74.01,
  latitude: 40.71,
  zoom: 16,
  pitch: 45
});

test('SliceExtension#getSliceModuleProps moves planes to the viewport center', () => {
  // The origin at the viewport center: offsets stay as given, normals become unit length
  const atCenter = getSliceModuleProps(mapViewport, {
    sliceOrigin: [-74.01, 40.71, 0],
    slicePlanes: [{normal: [0, 0, 2], offset: 12}]
  });
  expect(atCenter.planeCount).toBe(1);
  expect(atCenter.plane0[0]).toBeCloseTo(0);
  expect(atCenter.plane0[2]).toBeCloseTo(1);
  expect(atCenter.plane0[3]).toBeCloseTo(12, 3);

  // 100 m east of the center (approximately): an east-facing plane moves 100 m
  const metersPerDegree = 111319.49 * Math.cos((40.71 * Math.PI) / 180);
  const east = getSliceModuleProps(mapViewport, {
    sliceOrigin: [-74.01 + 100 / metersPerDegree, 40.71, 0],
    slicePlanes: [{normal: [1, 0, 0]}]
  });
  expect(east.plane0[3]).toBeGreaterThan(99);
  expect(east.plane0[3]).toBeLessThan(101);

  // An elevated origin moves a horizontal plane up
  const up = getSliceModuleProps(mapViewport, {
    sliceOrigin: [-74.01, 40.71, 30],
    slicePlanes: [{normal: [0, 0, 1], offset: 5}]
  });
  expect(up.plane0[3]).toBeCloseTo(35, 3);
});

test('SliceExtension#getSliceModuleProps ignores zero normals and extra planes', () => {
  const plane = {normal: [1, 0, 0] as [number, number, number]};
  const props = getSliceModuleProps(mapViewport, {
    sliceOrigin: [-74.01, 40.71, 0],
    slicePlanes: [{normal: [0, 0, 0]}, plane, plane, plane, plane]
  });
  // The zero normal uses one of the 4 slots, and the fifth plane is dropped
  expect(props.planeCount).toBe(3);
});

test('SliceExtension#getSliceModuleProps in a non-geospatial view', () => {
  const viewport = new OrthographicViewport({
    width: 400,
    height: 400,
    target: [50, 20, 0],
    zoom: 0
  });
  const props = getSliceModuleProps(viewport, {
    sliceOrigin: [60, 20, 0],
    slicePlanes: [{normal: [1, 0, 0], offset: 5}]
  });
  // Origin 10 units east of the target, plane 5 units further
  expect(props.plane0[3]).toBeCloseTo(15, 3);
});

test('SliceExtension#getGlobeEastNorthUp matches the deck.gl globe frame', () => {
  // Longitude 0 lies on -y and the north pole on +z
  const [east, north, up] = getGlobeEastNorthUp([0, -256, 0]);
  expect(east.map(v => v + 0)).toEqual([1, 0, 0]);
  expect(north.map(v => v + 0)).toEqual([0, 0, 1]);
  expect(up.map(v => v + 0)).toEqual([0, -1, 0]);
  // At 90° E, up is +x and east is +y
  const at90 = getGlobeEastNorthUp([256, 0, 0]);
  expect(at90[0][1]).toBeCloseTo(1);
  expect(at90[2][0]).toBeCloseTo(1);
  expect(at90[1][2]).toBeCloseTo(1);
});

test('SliceExtension#getSliceModuleProps in a GlobeView', () => {
  const viewport = new GlobeViewport({
    width: 800,
    height: 600,
    longitude: -74.01,
    latitude: 40.71,
    zoom: 15
  });
  const [east, north, up] = getGlobeEastNorthUp(viewport.projectPosition([-74.01, 40.71, 0]));

  // At the viewport center: the normal turns into globe axes, the offset stays
  const atCenter = getSliceModuleProps(viewport, {
    sliceOrigin: [-74.01, 40.71, 0],
    slicePlanes: [{normal: [0, 0, 1], offset: 12}, {normal: [0, 3, 0]}]
  });
  for (let i = 0; i < 3; i++) {
    expect(atCenter.plane0[i]).toBeCloseTo(up[i], 6);
    expect(atCenter.plane1[i]).toBeCloseTo(north[i], 6);
  }
  expect(atCenter.plane0[3]).toBeCloseTo(12, 1);
  expect(atCenter.unitsPerMeter[0]).toBe(atCenter.unitsPerMeter[2]);

  // Away from the viewport center: the reference point is the slice origin, so the offset stays
  // as given, and the normal uses the east/north/up frame of the slice origin
  const metersPerDegree = 111319.49 * Math.cos((40.71 * Math.PI) / 180);
  const sliceOrigin: [number, number, number] = [-74.01 + 100 / metersPerDegree, 40.71, 30];
  const away = getSliceModuleProps(viewport, {sliceOrigin, slicePlanes: [{normal: [1, 0, 0]}]});
  const originCommon = viewport.projectPosition(sliceOrigin);
  const [eastAtOrigin] = getGlobeEastNorthUp(originCommon);
  for (let i = 0; i < 3; i++) {
    expect(away.commonOrigin[i]).toBeCloseTo(originCommon[i], 9);
    expect(away.plane0[i]).toBeCloseTo(eastAtOrigin[i], 9);
  }
  expect(away.plane0[3]).toBe(0);
  // The shader projects the origin again from lng/lat in the globe projection
  expect(away.originLngLat).toEqual(sliceOrigin);
  expect(east[0]).not.toBeCloseTo(eastAtOrigin[0], 9);
});

test('SliceExtension#PointCloudLayer Arrow columns refuse extensions (deck.gl #11029)', () => {
  // deck.gl 10 draws PointCloudLayer Arrow columns on a separate path that throws when the layer
  // has extensions. Binary attributes work. This test fails when deck.gl removes the guard.
  const xyz = makeData({type: new Float32(), data: new Float32Array([0, 0, 0, 1, 1, 1])});
  const type = new FixedSizeList(3, new Field('xyz', new Float32()));
  const positions = makeVector(makeData({type, length: 2, nullCount: 0, child: xyz}));
  const errors: string[] = [];
  testLayer({
    Layer: PointCloudLayer,
    testCases: [
      {
        props: {
          id: 'slice-arrow-point-cloud',
          coordinateSystem: 'cartesian',
          data: new Table({positions}),
          getPosition: positions,
          extensions: [new SliceExtension()],
          slicePlanes: [{normal: [1, 0, 0]}]
        }
      }
    ] as LayerTestCase[],
    onError: (error: Error) => errors.push(error.message)
  });
  expect(errors.join('\n')).toMatch(/PointCloud Arrow columns do not support extensions/);

  const binaryErrors: unknown[] = [];
  testLayer({
    Layer: PointCloudLayer,
    testCases: [
      {
        props: {
          id: 'slice-binary-point-cloud',
          coordinateSystem: 'cartesian',
          data: {
            length: 2,
            attributes: {getPosition: {value: new Float32Array([0, 0, 0, 1, 1, 1]), size: 3}}
          },
          extensions: [new SliceExtension()],
          slicePlanes: [{normal: [1, 0, 0]}]
        },
        onAfterUpdate: ({layer}) => {
          expect(layer.getModels().length).toBeGreaterThan(0);
        }
      }
    ] as LayerTestCase[],
    onError: error => binaryErrors.push(error)
  });
  expect(binaryErrors).toEqual([]);
});

test('SliceExtension#layers', () => {
  const testCases: LayerTestCase[] = [
    {
      props: {
        id: 'slice-scatterplot',
        data: [{position: [-74.01, 40.71]}],
        getPosition: d => d.position,
        extensions: [new SliceExtension()],
        sliceOrigin: [-74.01, 40.71, 0],
        slicePlanes: [{normal: [0, 0, 1], offset: 10}]
      },
      onAfterUpdate: ({layer}) => {
        expect(layer.getModels().length).toBeGreaterThan(0);
      }
    }
  ];
  testLayer({Layer: ScatterplotLayer, testCases, onError: err => expect(err).toBeFalsy()});

  testLayer({
    Layer: SolidPolygonLayer,
    testCases: [
      {
        props: {
          id: 'slice-extruded',
          data: [
            {
              polygon: [
                [-74.011, 40.709],
                [-74.009, 40.709],
                [-74.009, 40.711],
                [-74.011, 40.711]
              ]
            }
          ],
          getPolygon: d => d.polygon,
          extruded: true,
          getElevation: 50,
          extensions: [new SliceExtension()],
          slicePlanes: [{normal: [1, 1, 0]}]
        },
        onAfterUpdate: ({layer}) => {
          expect(layer.getModels().length).toBeGreaterThan(0);
        }
      }
    ] as LayerTestCase[],
    onError: err => expect(err).toBeFalsy()
  });
});
