import {useEffect, useState} from 'preact/hooks';

export type Route =
  | {name: 'login'; params?: URLSearchParams}
  | {name: 'home'}
  | {name: 'help'}
  | {name: 'account'; params?: URLSearchParams}
  | {name: 'sessions'; deviceId: string}
  | {name: 'chat'; deviceId: string; sessionId: string};

export function parse(hash: string): Route {
  const [path = '', query = ''] = hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(query);
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'login') return {name: 'login', params};
  if (parts[0] === 'account') return {name: 'account', params};
  if (parts[0] === 'help') return {name: 'help'};
  if (parts[0] === 'd' && parts[1]) {
    if (parts[2] === 's' && parts[3]) return {name: 'chat', deviceId: parts[1], sessionId: parts[3]};
    return {name: 'sessions', deviceId: parts[1]};
  }
  return {name: 'home'};
}

export function href(route: Route): string {
  switch (route.name) {
    case 'login':
      return '#/login';
    case 'home':
      return '#/';
    case 'account':
      return '#/account';
    case 'help':
      return '#/help';
    case 'sessions':
      return `#/d/${encodeURIComponent(route.deviceId)}`;
    case 'chat':
      return `#/d/${encodeURIComponent(route.deviceId)}/s/${encodeURIComponent(route.sessionId)}`;
  }
}

export function go(route: Route, replace = false): void {
  const target = href(route);
  if (replace) history.replaceState(null, '', target);
  else location.hash = target;
  if (replace) window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** Back within the app when there is history, otherwise to a sensible parent. */
export function back(fallback: Route): void {
  if (history.length > 1 && sessionStorage.getItem('dshm:nav') === '1') history.back();
  else go(fallback, true);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parse(location.hash));
  useEffect(() => {
    const on = () => {
      sessionStorage.setItem('dshm:nav', '1');
      setRoute(parse(location.hash));
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
