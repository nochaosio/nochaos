import { Plus, Templates } from '../components/icons.jsx';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { Page } from '../components/Shell.jsx';
import { Card, Empty, ErrorText, Loading, PageHeader } from '../components/ui.jsx';
import { useLinkWithFilters, useMe } from '../lib/context.jsx';
import { useAsync } from '../lib/hooks.js';
import { can } from '../lib/roles.js';

/**
 * Dashboard templates (module templates): ready-made boards with variables,
 * installed as a native dashboard the account then owns and edits.
 */
export default function DashboardTemplates() {
  const { me } = useMe();
  const navigate = useNavigate();
  const link = useLinkWithFilters();
  const ro = !can(me, 'member');
  const list = useAsync(() => api.dashboardTemplates(), []);
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  const install = async (t) => {
    setBusy(t.id);
    setErr(null);
    try {
      const d = await api.installTemplate(t.id);
      navigate(link(`/dashboards/${d.id}`));
    } catch (x) {
      setErr(x.status === 409 ? new Error(`You already have a dashboard named "${t.title}": rename it to install the template again.`) : x);
      setBusy(null);
    }
  };
  const groups = {};
  for (const t of list.data || []) (groups[t.category] ||= []).push(t);
  return (
    <Page crumbs={[['Dashboards', '/dashboards'], ['Templates']]}>
      <PageHeader title="Dashboard templates"
        subtitle="Ready-made dashboards with variables ($service, $host, $country...). Installing one creates a dashboard of yours: change it as you like. A template that reads a module turned off for this account cannot be installed." />
      <ErrorText error={list.error} />
      <ErrorText error={err} />
      {list.loading && !list.data ? <Loading rows={6} /> : (list.data || []).length === 0 ? <Empty icon={Templates} title="No templates" /> : (
        Object.entries(groups).map(([cat, items]) => (
          <section key={cat} style={{ marginBottom: 20 }}>
            <h2 className="eyebrow" style={{ margin: '0 0 8px' }}>{cat}</h2>
            <div className="grid g3">
              {items.map((t) => {
                const missing = t.missing_modules || [];
                return (
                  <Card key={t.id} title={t.title} hint={`${t.panels} panels`}
                    actions={!ro && (
                      <button className="btn primary sm" disabled={busy !== null || missing.length > 0} title={missing.length ? `Needs: ${missing.join(', ')}` : 'Create a dashboard from this template'}
                        onClick={() => install(t)}><Plus />{busy === t.id ? 'Installing' : 'Install'}</button>
                    )}>
                    <p className="small" style={{ margin: '0 0 8px' }}>{t.description}</p>
                    <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                      {t.variables.map((v) => <span key={v} className="tag">{v}</span>)}
                      {t.sources.map((s) => <span key={s} className="badge info">{s}</span>)}
                      {missing.map((m) => <span key={m} className="badge warn">needs {m}</span>)}
                    </div>
                    <ul className="small subtle" style={{ margin: '8px 0 0', paddingLeft: 16 }}>
                      {t.preview.slice(0, 6).map((p) => <li key={p.id}>{p.title}</li>)}
                    </ul>
                  </Card>
                );
              })}
            </div>
          </section>
        ))
      )}
    </Page>
  );
}
