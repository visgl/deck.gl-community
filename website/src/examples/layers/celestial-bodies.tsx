import {GITHUB_TREE} from '../../constants/defaults';
import {makeImperativeExample} from '../../components';

export default makeImperativeExample(
  {
    title: 'CelestialBodyLayer',
    deviceTabs: true,
    code: `${GITHUB_TREE}/examples/layers/celestial-bodies`,
    async mount(container, props) {
      const {mountCelestialBodiesExample} = await import(
        '../../../../examples/layers/celestial-bodies/app'
      );
      return mountCelestialBodiesExample(container, props);
    }
  },
  {addInfoPanel: false}
);
