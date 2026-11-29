import { Link } from 'react-router-dom';
import { PageHeader } from './workspace/ui';

export { RepositoryDetail } from './screens/RepositoryDetail';
export { PullDetail } from './screens/PullRequest';
export { Findings } from './screens/Findings';
export { Scans, ScanReport } from './screens/Scans';
export { NewScan } from './screens/NewScan';
export { Rules } from './screens/Rules';
export { Integrations } from './screens/Integrations';
export { Help, Members, Settings } from './screens/Settings';

export { Overview as Home } from './screens/Overview';

export { Repositories } from './screens/Directories';

export function NotFound({ title = 'Page unavailable', description = 'This workspace page could not be found.' }: {
  title?: string;
  description?: string;
}) {
  return <div className="ws-page"><PageHeader title={title} description={description} />
    <div className="ws-inline-actions"><Link className="ws-button" to="/app">Overview</Link><Link className="ws-button" to="/app/scans">Scans</Link></div></div>;
}
