import { useSearchParams } from 'react-router-dom';
import DashboardList from '../components/dashboards/DashboardList.jsx';
import { DashboardsPage as GrafanaDashboardPage } from './Embedded.jsx';

// Native dashboards. The pieces live in components/dashboards/ (list, view
// with the grid, panel editor, visualizations) and the pure logic in lib/
// (grid.js, panels.js, promql.js, oqlbuild.js, formula.js, units.js).
export { default as DashboardView } from '../components/dashboards/DashboardView.jsx';
export { PanelView } from '../components/dashboards/Panel.jsx';

/**
 * Dashboards: the account's native dashboards and the provisioned Grafana
 * ones. /dashboards?d=<uid> still opens a Grafana board.
 */
export default function Dashboards() {
  const [params] = useSearchParams();
  if (params.get('d')) return <GrafanaDashboardPage />;
  return <DashboardList />;
}
