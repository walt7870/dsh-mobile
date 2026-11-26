/** Load a view on first use; the module is fetched once and shared. Shows a quiet shell meanwhile. */
import type {ComponentType} from 'preact';
import {useEffect, useState} from 'preact/hooks';
import {Spinner} from '../components/ui';

export function lazyView<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> & {preload: () => Promise<unknown>} {
  let loaded: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  const preload = () => (pending ??= load().then(c => (loaded = c)));
  function LazyView(props: P) {
    const [, setReady] = useState(Boolean(loaded));
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (loaded) return;
      preload().then(
        () => setReady(true),
        () => {
          pending = undefined;
          setFailed(true);
        }
      );
    }, []);
    if (loaded) {
      const View = loaded;
      return <View {...props} />;
    }
    return (
      <div class="view-loading" role="status">
        {failed ? (
          <>
            <p>页面加载失败，请检查网络。</p>
            <button class="btn" onClick={() => location.reload()}>
              重新加载
            </button>
          </>
        ) : (
          <Spinner label="正在加载" />
        )}
      </div>
    );
  }
  return Object.assign(LazyView, {preload});
}
