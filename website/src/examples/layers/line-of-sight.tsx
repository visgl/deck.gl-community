import {GITHUB_TREE} from '../../constants/defaults';
import {makeImperativeExample} from '../../components';

export default makeImperativeExample(
  {
    title: 'Line of sight',
    deviceTabs: true,
    code: `${GITHUB_TREE}/examples/layers/line-of-sight`,
    async mount(container, props) {
      const {mountLineOfSightExample} = await import(
        '../../../../examples/layers/line-of-sight/app'
      );
      return mountLineOfSightExample(container, props);
    }
  },
  {addInfoPanel: false}
);
