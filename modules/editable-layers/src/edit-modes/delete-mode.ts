import {SimpleFeatureCollection} from '../utils/geojson-types';

import {GeoJsonEditMode} from './geojson-edit-mode';
import {ClickEvent, ModeProps} from './types';
export class DeleteMode extends GeoJsonEditMode {
  handleClick(event: ClickEvent, props: ModeProps<SimpleFeatureCollection>): void {
    // A touch click may have no preceding hover. Never delete using a stale hover index.
    const selectedFeatureIndexes = event.picks
      .filter(pick => !pick.isGuide)
      .map(pick => pick.index);
    if (selectedFeatureIndexes.length > 0) {
      const indexToDelete = selectedFeatureIndexes[0];

      const features = props.data.features.filter((_, index) => index !== indexToDelete);
      const updatedData = {
        ...props.data,
        features
      };

      const editAction = {
        updatedData,
        editType: 'deleteFeature',
        editContext: {
          featureIndexes: selectedFeatureIndexes
        }
      };

      props.onEdit(editAction);
    }
  }
}
