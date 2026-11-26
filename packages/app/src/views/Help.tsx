import {DesktopInstall, Faq, GetApp, Pairing} from '../components/Guide';
import {back} from '../lib/router';
import {TopBar} from '../components/ui';

/** Install and pairing guide, reachable from the app (#/help) whether signed in or not. */
export function Help(props: {signedIn: boolean}) {
  return (
    <div class="screen">
      <TopBar title="使用说明" onBack={() => back({name: 'home'})} />
      <main class="content guide-page">
        <GetApp />
        <DesktopInstall />
        <Pairing />
        <Faq />
        {!props.signedIn ? (
          <a class="btn primary block" href="#/login">
            登录 / 注册
          </a>
        ) : null}
      </main>
    </div>
  );
}
