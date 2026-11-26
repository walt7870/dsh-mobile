import {hydrate, render} from 'preact';
import {useEffect, useState} from 'preact/hooks';
import type {PublicUser} from '@dsh-mobile/protocol';
import './styles.css';
import './landing.css';
import type {RelayConfig} from './lib/api';
import {bootData, rememberSignedIn, wasSignedIn} from './lib/boot';
import {lazyView} from './lib/lazy';
import {go, useRoute} from './lib/router';
import {Alert, CenterState, Spinner} from './components/ui';
import {Landing} from './views/Landing';
import {ShellUpdateBanner} from './components/Guide';

// Signed-in screens load on demand; the chat view carries the Markdown renderer.
const Devices = lazyView(() => import('./views/Devices').then(m => m.Devices));
const Sessions = lazyView(() => import('./views/Sessions').then(m => m.Sessions));
const Chat = lazyView(() => import('./views/Chat').then(m => m.Chat));
const Account = lazyView(() => import('./views/Account').then(m => m.Account));
const Help = lazyView(() => import('./views/Help').then(m => m.Help));

let autoOpened = false;
/** Open the last used computer directly, once per page load (not when the user navigates back). */
function takeAutoOpen(): boolean {
  if (autoOpened) return false;
  autoOpened = true;
  return true;
}

function App() {
  const route = useRoute();
  // Returning users start on the app shell; visitors start on the (prerendered) home page.
  const [user, setUser] = useState<PublicUser | null | undefined>(() => (wasSignedIn() ? undefined : null));
  const [config, setConfig] = useState<RelayConfig | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const boot = async () => {
    setBootError(null);
    try {
      const data = await bootData();
      setConfig(data.config);
      setUser(data.user);
      rememberSignedIn(data.user !== null);
    } catch (e) {
      if (wasSignedIn()) setBootError(e instanceof Error ? e.message : '无法连接服务');
    }
  };

  useEffect(() => void boot(), []);

  useEffect(() => {
    if (!user) return;
    // Warm the next screens while the first one shows.
    void Devices.preload();
    void Sessions.preload();
    void Chat.preload();
  }, [Boolean(user)]);

  useEffect(() => {
    if (user === null && route.name !== 'login' && route.name !== 'home' && route.name !== 'help') go({name: 'home'}, true);
    if (user && route.name === 'login') go({name: 'home'}, true);
  }, [user, route.name]);

  const signedIn = (u: PublicUser) => {
    rememberSignedIn(true);
    setUser(u);
    go({name: 'home'}, true);
  };

  if (bootError) {
    return (
      <main class="auth">
        <Alert tone="error" action={<button class="btn small" onClick={() => void boot()}>重试</button>}>
          {bootError}
        </Alert>
      </main>
    );
  }
  if (user === undefined) return <CenterState icon={<Spinner />} title="DSH 随行" />;

  if (!user && route.name === 'help') return <Help signedIn={false} />;
  if (!user || route.name === 'login') {
    const error = route.name === 'login' ? (route.params?.get('error') ?? null) : null;
    return <Landing config={config} error={error} onSignedIn={signedIn} />;
  }

  switch (route.name) {
    case 'account':
      return (
        <Account
          user={user}
          config={config}
          notice={route.params?.get('linked') === 'feishu' ? '飞书账号已绑定' : null}
          onUser={setUser}
          onSignedOut={() => {
            void import('./lib/desktop').then(m => m.disposeDesktops());
            localStorage.removeItem('dshm:lastDevice');
            rememberSignedIn(false);
            setUser(null);
          }}
        />
      );
    case 'help':
      return <Help signedIn />;
    case 'sessions':
      return <Sessions key={route.deviceId} deviceId={route.deviceId} />;
    case 'chat':
      return <Chat key={`${route.deviceId}/${route.sessionId}`} deviceId={route.deviceId} sessionId={route.sessionId} />;
    default:
      return <Devices autoOpen={takeAutoOpen()} />;
  }
}

function Root() {
  return (
    <>
      <ShellUpdateBanner />
      <App />
    </>
  );
}

const root = document.getElementById('app')!;
// The build prerenders the home page into #app; reuse that markup instead of repainting it.
if (root.dataset.prerendered === 'home' && !wasSignedIn() && !document.documentElement.classList.contains('in-app')) hydrate(<Root />, root);
else {
  root.textContent = '';
  render(<Root />, root);
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, {scope: import.meta.env.BASE_URL}).catch(() => undefined);
}
