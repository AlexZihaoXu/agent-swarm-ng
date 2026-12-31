import { useEffect, useState } from 'react';

// highlight.js loads with the first text file preview; it escapes the source, so its HTML is safe to insert.
type Highlight = typeof import('highlight.js/lib/common').default;
let highlightLoading: Promise<Highlight> | undefined;
/** `text` as highlighted HTML by its file name; null while loading or for a language it does not know. */
export function useHighlighted(text: string | undefined, name: string) {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    setHtml(null);
    if (text === undefined) return;
    let cancelled = false;
    highlightLoading ??= import('highlight.js/lib/common').then(module => module.default);
    void highlightLoading
      .then(hljs => {
        const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
        if (!extension || !hljs.getLanguage(extension) || cancelled) return;
        setHtml(hljs.highlight(text, { language: extension, ignoreIllegals: true }).value);
      })
      .catch(() => {
        highlightLoading = undefined;
      });
    return () => {
      cancelled = true;
    };
  }, [text, name]);
  return html;
}
