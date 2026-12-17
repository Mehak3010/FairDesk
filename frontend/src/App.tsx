import { useState } from 'react';
import DropsView from './views/DropsView';
import VerifyView from './views/VerifyView';
import SettingsPanel from './views/SettingsPanel';

type Tab = 'drops' | 'verify';

export default function App() {
  const [tab, setTab] = useState<Tab>('drops');
  const [verifyDropId, setVerifyDropId] = useState<string>('');

  const openVerify = (dropId: string) => {
    setVerifyDropId(dropId);
    setTab('verify');
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">FairDraw</span>
          <span className="brand-sub">a provably fair drop draw</span>
        </div>
        <nav className="tabs">
          <button className={tab === 'drops' ? 'tab active' : 'tab'} onClick={() => setTab('drops')}>
            Enter
          </button>
          <button className={tab === 'verify' ? 'tab active' : 'tab'} onClick={() => setTab('verify')}>
            Verify
          </button>
        </nav>
      </header>

      <main className="content">
        {tab === 'drops' ? (
          <DropsView onVerify={openVerify} />
        ) : (
          <VerifyView initialDropId={verifyDropId} />
        )}
      </main>

      <SettingsPanel />

      <footer className="footer">
        <p>
          FairDraw proves the seed was committed before entries opened, the entry list was fixed
          before the seed was revealed, and anyone can recompute the winners. It does not prove
          entrants are real people.
        </p>
      </footer>
    </div>
  );
}
