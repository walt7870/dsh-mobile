/** Build-time render of the signed-out home page, injected into index.html (see scripts/build-static.mjs). */
import {renderToString} from 'preact-render-to-string';
import {Landing} from './views/Landing';

export function renderHome(): string {
  return renderToString(<Landing config={null} onSignedIn={() => undefined} />);
}
