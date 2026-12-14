// deck.gl-community
// SPDX-License-Identifier: MIT
import {readFileSync} from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import {expect, test} from 'vitest';
import {z} from 'zod';
import {CommunityGeoLayerSchemas} from '../src/schemas/community-geo-layers';

const cases = {
  TileSourceLayer: [
    {tileSource: '@@#tiles', showTileBorders: false},
    {tileSource: {url: '/tiles.json'}}
  ],
  SharedTile2DLayer: [
    {data: '@@#tileset', refinementStrategy: 'no-overlap', maxZoom: null},
    {data: [{url: '/tile.png'}]}
  ],
  SharedMVTLayer: [
    {data: '/tiles/{z}/{x}/{y}.mvt', getFillColor: [30, 60, 90], highlightedFeatureId: 7},
    {data: {tiles: ['/tiles/{z}/{x}/{y}.mvt']}}
  ],
  TileGridLayer: [
    {tile: '@@#tile', getLabel: '@@=index.z', labelBackgroundColor: [0, 0, 0, 128]},
    {tile: '@@#tile', labelBackgroundColor: [0, 0]}
  ],
  DelaunayCoverLayer: [
    {windField: '@@#weather', elevationScale: 12, lowColor: [30, 60, 90]},
    {windField: '@@#weather', lowColor: [300, 0, 0]}
  ],
  ElevationLayer: [
    {elevationData: '/height.png', bounds: [-125, 24, -66, 50], elevationRange: [-100, 4000]},
    {elevationData: '/height.png', bounds: [0, 0, 1, 1], elevationRange: [0, 1, 2]}
  ],
  ParticleLayer: [
    {windField: '@@#weather', numParticles: 200, trailLength: 12},
    {windField: '@@#weather', numParticles: 2.5}
  ],
  WindFieldLayer: [
    {windField: '@@#weather', gridWidth: 32, gridHeight: 16, time: 2.5},
    {windField: {stations: [], frames: []}}
  ],
  GlobalGridLayer: [
    {globalGrid: '@@#H3Grid', getCellId: '@@=cellId', extruded: true, getElevation: 10},
    {globalGrid: '@@#H3Grid', getCellId: '8928308280fffff'}
  ],
  BasemapLayer: [
    {style: '/style.json', mode: 'globe', globe: {config: {atmosphere: true}}},
    {style: '/style.json', globe: {config: {atmosphere: 'yes'}}}
  ],
  DataDrivenTile3DLayer: [
    {
      data: '/tileset.json',
      filtersByAttribute: {attributeName: 'height', value: 100},
      customizeColors: '@@#colorizeTile',
      colorsByAttribute: {
        attributeName: 'height',
        minValue: 0,
        maxValue: 100,
        minColor: [0, 0, 0, 255],
        maxColor: [255, 255, 255, 255],
        mode: 'replace'
      }
    },
    {data: '/tileset.json', filtersByAttribute: {attributeName: 'height', value: '100'}}
  ],
  SplatCaptureLayer: [
    {source: '@@#capture', anchor: [1, 2, 3], maxSplats: 1000},
    {source: '@@#capture', transform: [1, 2, 3]}
  ],
  SplatLayer: [
    {getSource: '@@#leaves', getScale: [2, 2, 3], maxSplats: 2000},
    {getSource: {positions: [0, 0, 0]}}
  ],
  TreeLayer: [
    {getPosition: '@@=position', getTreeType: "@@='oak'", getHeight: '@@=10', sizeScale: 2},
    {getTreeType: 'maple'}
  ]
} satisfies Record<keyof typeof CommunityGeoLayerSchemas, [object, object]>;

for (const [name, schema] of Object.entries(CommunityGeoLayerSchemas)) {
  const validate = new Ajv2020({strict: false}).compile(
    z.toJSONSchema(schema, {
      override: ({jsonSchema, zodSchema}) => {
        delete jsonSchema.id;
        if (zodSchema instanceof z.ZodTuple && !zodSchema.def.rest) {
          jsonSchema.minItems = zodSchema.def.items.length;
          jsonSchema.maxItems = zodSchema.def.items.length;
          jsonSchema.items = false;
        }
      }
    })
  );
  test(`${name} validates its JSON props and rejects unknown keys in both schemas`, () => {
    const [valid, invalid] = cases[name as keyof typeof cases];
    const good = {id: 'layer', '@@type': name, ...valid};
    const bad = {id: 'layer', '@@type': name, ...invalid};
    expect(schema.safeParse(good).success).toBe(true);
    expect(validate(good), JSON.stringify(validate.errors)).toBe(true);
    expect(schema.safeParse(bad).success).toBe(false);
    expect(validate(bad)).toBe(false);
    expect(schema.safeParse({...good, typoProperty: true}).success).toBe(false);
    expect(validate({...good, typoProperty: true})).toBe(false);
    if (name === 'TreeLayer') {
      for (const detail of ['low', 'medium', 'high']) {
        expect(schema.safeParse({...good, detail}).success).toBe(false);
        expect(validate({...good, detail})).toBe(false);
      }
    }
  });
}

test('shared tile layers accept only the named refinement strategies', () => {
  for (const name of ['SharedTile2DLayer', 'SharedMVTLayer'] as const) {
    const schema = CommunityGeoLayerSchemas[name];
    const layer = {id: 'layer', '@@type': name, data: '/tiles/{z}/{x}/{y}'};
    expect(schema.safeParse({...layer, refinementStrategy: 'never'}).success).toBe(true);
    expect(schema.safeParse({...layer, refinementStrategy: '@@#hideTiles'}).success).toBe(false);
    expect(schema.safeParse({...layer, refinementStrategy: '@@=tiles'}).success).toBe(false);
  }
});

test('accepts the public static and RAD scene controls in SplatLayer documents', () => {
  const document = {
    id: 'scene',
    '@@type': 'SplatLayer',
    data: '/scene.rad',
    transparency: 'auto',
    maxActiveSplats: 1000,
    maxResidentSplats: 4000,
    maxConcurrentLoads: 4,
    workerFactory: '@@#workers',
    onStatusChange: '@@#status',
    sortDomain: 'scene'
  };
  expect(CommunityGeoLayerSchemas.SplatLayer.safeParse(document).success).toBe(true);
  expect(
    CommunityGeoLayerSchemas.SplatLayer.safeParse({...document, maxConcurrentLoads: -1}).success
  ).toBe(false);
});

test('the existing global-grid gallery document uses the strict community schema', () => {
  const example = JSON.parse(
    readFileSync(
      new URL('../../../examples/playground/examples/06-global-grid.json', import.meta.url),
      'utf8'
    )
  );
  for (const layer of example.layers) {
    expect(CommunityGeoLayerSchemas.GlobalGridLayer.safeParse(layer).success).toBe(true);
  }
});

test('basemap style documents retain JSON expressions without admitting executable values', () => {
  const style = {
    version: 8,
    sources: {tiles: {type: 'vector', tiles: ['/tiles/{z}/{x}/{y}.pbf']}},
    layers: [
      {
        id: 'water',
        type: 'fill',
        source: 'tiles',
        'source-layer': 'water',
        paint: {'fill-color': ['case', ['==', ['get', 'class'], 'ocean'], '#126', '#369']}
      }
    ]
  };
  const schema = CommunityGeoLayerSchemas.BasemapLayer;
  const layer = {id: 'basemap', '@@type': 'BasemapLayer', style};
  expect(schema.safeParse(layer).success).toBe(true);
  expect(
    schema.safeParse({...layer, style: {...style, sources: {tiles: {tiles: [3]}}}}).success
  ).toBe(false);
  expect(
    schema.safeParse({
      ...layer,
      style: {...style, layers: [{...style.layers[0], paint: {'fill-color': () => '#126'}}]}
    }).success
  ).toBe(false);
});

test('prepared wind fields, tile sources, headers and grid adapters require host references', () => {
  for (const [schema, key] of [
    [CommunityGeoLayerSchemas.WindFieldLayer, 'windField'],
    [CommunityGeoLayerSchemas.ParticleLayer, 'windField'],
    [CommunityGeoLayerSchemas.DelaunayCoverLayer, 'windField'],
    [CommunityGeoLayerSchemas.TileSourceLayer, 'tileSource'],
    [CommunityGeoLayerSchemas.TileGridLayer, 'tile'],
    [CommunityGeoLayerSchemas.GlobalGridLayer, 'globalGrid']
  ] as const) {
    for (const resource of [{}, '/resource.json', {'@@type': 'Resource'}, () => ({})]) {
      expect(
        schema.safeParse({id: 'layer', '@@type': schema.shape['@@type'].value, [key]: resource})
          .success
      ).toBe(false);
    }
  }
});

test('tree accessors accept typed constants and serialized functions', () => {
  const schema = CommunityGeoLayerSchemas.TreeLayer;
  const layer = {id: 'trees', '@@type': 'TreeLayer'};
  const constants = {
    getPosition: [1, 2, 3],
    getTreeType: 'citrus',
    getSeason: 'winter',
    getHeight: 12,
    getTrunkColor: null,
    getCanopyColor: [30, 120, 40],
    getCrop: {kind: 'lemon', color: [255, 220, 10], count: 4, radius: 0.1},
    getGrowth: 0.8,
    getLean: [20, 110],
    getCoverageWeight: 0.5
  };
  expect(schema.safeParse({...layer, ...constants}).success).toBe(true);
  expect(
    schema.safeParse({...layer, lodBias: -1, windEnabled: false, shadowEnabled: false}).success
  ).toBe(true);
  for (const key of Object.keys(schema.shape).filter(
    name => name.startsWith('get') && name !== 'getPolygonOffset'
  )) {
    for (const value of ['@@=value', '@@#accessor', {'@@function': 'createAccessor', value: 10}]) {
      expect(schema.safeParse({...layer, [key]: value}).success).toBe(true);
    }
  }
  for (const invalid of [
    {getTreeType: 'maple'},
    {getCrop: [constants.getCrop]},
    {getCrop: {...constants.getCrop, ripeness: 0.7}},
    {getPosition: [1]},
    {getSeason: 'monsoon'},
    {getCrop: {kind: 'orange', color: [255, 0, 0], count: 4, radius: 0.1}},
    {getGrowth: 1.5},
    {quality: 'photoreal'},
    {foveationStrength: 0.2},
    {characteristics: {leafColor: 1}},
    {maxCanopySplats: 'auto'},
    {maxCanopyPixels: 10_000},
    {maxShadowSplats: 1},
    {shadowEnabled: 'true'}
  ]) {
    expect(schema.safeParse({...layer, ...invalid}).success).toBe(false);
  }
});

test('tree transitions validate interpolation settings and accessor keys', () => {
  const schema = CommunityGeoLayerSchemas.TreeLayer;
  const layer = {id: 'trees', '@@type': 'TreeLayer'};
  expect(
    schema.safeParse({
      ...layer,
      transitions: {
        getTree: 1000,
        getGrowth: {type: 'interpolation', duration: 800, easing: '@@#ease'},
        getCrop: {duration: 300},
        getDamage: false,
        getLean: null
      }
    }).success
  ).toBe(true);
  expect(schema.safeParse({...layer, transitions: null}).success).toBe(true);
  for (const transitions of [
    {getGrowth: {type: 'spring'}},
    {getGrowth: {duration: 1000, enter: '@@#enter'}},
    {getGrowth: {duration: 1000, onStart: '@@#start'}},
    {getGrowth: {duration: 1000, onEnd: '@@#end'}},
    {getGrowth: {duration: 1000, onInterrupt: '@@#interrupt'}},
    {getGrowth: {easing: '@@#ease'}},
    {getTreeType: 1000}
  ]) {
    expect(schema.safeParse({...layer, transitions}).success).toBe(false);
  }
});

test('supports unified authored traits without requiring renderer configuration', () => {
  const valid = {
    id: 'trees',
    '@@type': 'TreeLayer',
    getTree: {
      species: 'citrus',
      height: 5,
      crownRadius: 2,
      season: 'winter',
      health: 0.75,
      damage: 0.1,
      characteristics: {leafSize: 1.2, twigDroop: 0.9}
    }
  };
  expect(CommunityGeoLayerSchemas.TreeLayer.safeParse(valid).success).toBe(true);
  expect(
    CommunityGeoLayerSchemas.TreeLayer.safeParse({...valid, getTree: {species: 'maple'}}).success
  ).toBe(false);
});

test('basemap font overrides accept CSS families and registered callbacks', () => {
  const schema = CommunityGeoLayerSchemas.BasemapLayer;
  const layer = {id: 'basemap', '@@type': 'BasemapLayer', style: '/style.json'};
  for (const fontFamily of [null, 'serif', '@@#chooseFont', {'@@function': 'chooseFont'}]) {
    expect(schema.safeParse({...layer, fontFamily}).success).toBe(true);
  }
  for (const fontFamily of [12, {}, () => 'serif']) {
    expect(schema.safeParse({...layer, fontFamily}).success).toBe(false);
  }
});

test('flat splat inputs accept host assets, typed affine transforms and explicit transparency', () => {
  const schema = CommunityGeoLayerSchemas.SplatLayer;
  const layer = {
    id: 'splats',
    '@@type': 'SplatLayer',
    getSource: '@@#asset',
    transparency: 'weighted',
    maxTotalSplats: 1000
  };
  expect(schema.safeParse(layer).success).toBe(true);
  expect(
    schema.safeParse({
      ...layer,
      getTransformMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    }).success
  ).toBe(true);
  expect(schema.safeParse({...layer, getTransformMatrix: [1, 2, 3]}).success).toBe(false);
  expect(schema.safeParse({...layer, transparency: 'automatic'}).success).toBe(false);
  // Assets and their hierarchies travel only through data or getSource.
  expect(schema.safeParse({...layer, source: '@@#asset'}).success).toBe(false);
  expect(schema.safeParse({...layer, hierarchy: '@@#hierarchy'}).success).toBe(false);
});

test('registers the exported SharedMVTLayer with its built-in playground schema', async () => {
  const {SharedMVTLayer} = await import('../../layers/src/geo-layers');
  const {createPlaygroundResolver} = await import('../src/runtime/playground-resolver');
  expect(() => createPlaygroundResolver({layers: {SharedMVTLayer}})).not.toThrow();
});
