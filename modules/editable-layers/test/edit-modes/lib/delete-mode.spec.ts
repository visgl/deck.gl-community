import {describe, it, expect, vi} from 'vitest';
import {DeleteMode} from '../../../src/edit-modes/delete-mode';
import {ClickEvent, ModeProps} from '../../../src/edit-modes/types';
import {FeatureCollection} from '../../../src/utils/geojson-types';

describe('DeleteMode', () => {
  it('uses the click instead of a stale hover and ignores guide indices', () => {
    const props = {
      data: {type: 'FeatureCollection', features: [{id: 0}, {id: 1}]},
      lastPointerMoveEvent: {picks: [{index: 0}]},
      onEdit: vi.fn()
    };
    const mode = new DeleteMode();
    mode.handleClick({picks: []} as ClickEvent, props as any);
    expect(props.onEdit).not.toHaveBeenCalled();
    mode.handleClick({picks: [{index: 0, isGuide: true}, {index: 1}]} as ClickEvent, props as any);
    expect(props.onEdit.mock.calls[0][0].updatedData.features).toEqual([{id: 0}]);
  });

  it('should not call onEdit when no features are selected', () => {
    const deleteMode = new DeleteMode();
    const props: ModeProps<FeatureCollection> = {
      data: {type: 'FeatureCollection', features: []},
      selectedIndexes: [],
      lastPointerMoveEvent: {picks: []},
      onEdit: vi.fn()
    };

    deleteMode.handleClick({picks: props.lastPointerMoveEvent.picks} as ClickEvent, props);

    expect(props.onEdit).not.toHaveBeenCalled();
  });

  it('should call onEdit with correct parameters when one feature is selected', () => {
    const deleteMode = new DeleteMode();
    const props: ModeProps<FeatureCollection> = {
      data: {
        type: 'FeatureCollection',
        features: [
          {type: 'Feature', geometry: {type: 'Point', coordinates: [0, 0]}, properties: {}}
        ]
      },
      selectedIndexes: [],
      lastPointerMoveEvent: {picks: [{index: 0}]},
      onEdit: vi.fn()
    };

    deleteMode.handleClick({picks: props.lastPointerMoveEvent.picks} as ClickEvent, props);

    expect(props.onEdit).toHaveBeenCalledWith({
      updatedData: {type: 'FeatureCollection', features: []},
      editType: 'deleteFeature',
      editContext: {featureIndexes: [0]}
    });
  });

  it('should call onEdit with correct parameters when multiple features are selected', () => {
    const deleteMode = new DeleteMode();
    const props: ModeProps<FeatureCollection> = {
      data: {
        type: 'FeatureCollection',
        features: [
          {type: 'Feature', geometry: {type: 'Point', coordinates: [0, 0]}, properties: {}},
          {type: 'Feature', geometry: {type: 'Point', coordinates: [1, 1]}, properties: {}}
        ]
      },
      selectedIndexes: [],
      lastPointerMoveEvent: {picks: [{index: 0}, {index: 1}]},
      onEdit: vi.fn()
    };

    deleteMode.handleClick({picks: props.lastPointerMoveEvent.picks} as ClickEvent, props);

    expect(props.onEdit).toHaveBeenCalledWith({
      updatedData: {
        type: 'FeatureCollection',
        features: [
          {type: 'Feature', geometry: {type: 'Point', coordinates: [1, 1]}, properties: {}}
        ]
      },
      editType: 'deleteFeature',
      editContext: {featureIndexes: [0, 1]}
    });
  });
});
