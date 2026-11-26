import DOMPurify from 'dompurify';
import {marked} from 'marked';
import {useMemo} from 'preact/hooks';

marked.setOptions({gfm: true, breaks: true});

DOMPurify.addHook('afterSanitizeAttributes', node => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

export function Markdown(props: {text: string; class?: string}) {
  const html = useMemo(() => {
    const raw = marked.parse(props.text, {async: false}) as string;
    return DOMPurify.sanitize(raw, {FORBID_TAGS: ['style', 'form', 'input', 'iframe'], FORBID_ATTR: ['style']});
  }, [props.text]);
  return <div class={`md ${props.class ?? ''}`} dangerouslySetInnerHTML={{__html: html}} />;
}
