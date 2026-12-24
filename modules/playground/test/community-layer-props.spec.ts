// deck.gl-community
// SPDX-License-Identifier: MIT
import {Layer} from '@deck.gl/core';
import {ScatterplotLayer} from '@deck.gl/layers';
import {describe, expect, test} from 'vitest';
import {createPlaygroundResolver} from '../src/runtime/playground-resolver';
import {
  EditableGeoJsonLayerSchema,
  EditableH3ClusterLayerSchema,
  SelectionLayerSchema,
  TreeLayerSchema
} from '../src/schemas/community';

const FEATURES = {type: 'FeatureCollection', features: []};
// Each layer with the smallest set of props it validates with.
const EDITABLE_LAYERS = {
  EditableGeoJsonLayer: {schema: EditableGeoJsonLayerSchema, base: {data: FEATURES}},
  EditableH3ClusterLayer: {schema: EditableH3ClusterLayerSchema, base: {}},
  SelectionLayer: {schema: SelectionLayerSchema, base: {}}
};

describe('TreeLayer materials', () => {
  const tree = (props: Record<string, unknown>) =>
    TreeLayerSchema.safeParse({'@@type': 'TreeLayer', id: 'trees', ...props}).success;

  test('accept Phong materials, including unlit, and null', () => {
    expect(
      tree({
        woodMaterial: {ambient: 0.3, diffuse: 0.7, shininess: 8, specularColor: [40, 40, 40]},
        foliageMaterial: {unlit: true},
        cropMaterial: null
      })
    ).toBe(true);
  });

  test('reject the boolean form of a layer material and unknown coefficients', () => {
    for (const name of ['woodMaterial', 'foliageMaterial', 'cropMaterial']) {
      expect(tree({[name]: true}), name).toBe(false);
      expect(tree({[name]: {roughness: 1}}), name).toBe(false);
    }
  });
});

describe.each(Object.entries(EDITABLE_LAYERS))('%s input props', (type, {schema, base}) => {
  const editable = (props: Record<string, unknown>) =>
    schema.safeParse({'@@type': type, id: 'edit', ...base, ...props}).success;

  test('validates its base props', () => {
    expect(editable({})).toBe(true);
  });

  test('accept an eventTarget constant or null, and autoPreventMapInteractions', () => {
    expect(editable({eventTarget: '@@#mapCanvas', autoPreventMapInteractions: false})).toBe(true);
    expect(editable({eventTarget: null})).toBe(true);
  });

  test('reject an eventTarget that is not a registered constant', () => {
    expect(editable({eventTarget: 'mapCanvas'})).toBe(false);
    expect(editable({eventTarget: {}})).toBe(false);
    expect(editable({autoPreventMapInteractions: 'yes'})).toBe(false);
  });
});

test('resolves an eventTarget constant to the host element', () => {
  const mapCanvas = {tagName: 'CANVAS'};
  const resolver = createPlaygroundResolver({
    layers: {EditableGeoJsonLayer: {type: ScatterplotLayer, schema: EditableGeoJsonLayerSchema}},
    constants: {mapCanvas}
  });
  try {
    const result = resolver.resolve(
      {
        layers: [
          {
            '@@type': 'EditableGeoJsonLayer',
            id: 'edit',
            data: FEATURES,
            eventTarget: '@@#mapCanvas'
          }
        ]
      },
      {}
    );
    expect((result.props.layers as Layer[])[0].props.eventTarget).toBe(mapCanvas);
  } finally {
    resolver.finalize();
  }
});
