// From home-inference-cluster-v1 (MIT, Copyright (c) 2026 Alex Xu).
// Puts src/theme-boot.ts in the page's head as a classic, blocking script from our own origin
// (/assets/theme-boot-<hash>.js, cached like the other assets), in place of the marker in index.html.

import { build, type Plugin } from 'vite';

/** The script as one self-contained piece of code. */
export async function bundleThemeBoot(): Promise<string> {
  const out = await build({
    configFile: false,
    logLevel: 'warn',
    publicDir: false,
    build: {
      write: false,
      lib: {
        entry: decodeURIComponent(new URL('./src/theme-boot.ts', import.meta.url).pathname),
        formats: ['iife'],
        name: 'themeBoot',
      },
    },
  });
  const chunks = (Array.isArray(out) ? out : [out])
    .flatMap(o => ('output' in o ? o.output : []))
    .filter(c => c.type === 'chunk');
  if (chunks.length !== 1) throw new Error(`theme-boot: expected one chunk, got ${chunks.length}`);
  return chunks[0]!.code;
}

const MARKER = '<!-- theme-boot -->';

export function themeBoot(): Plugin {
  let code = '';
  let file = '';
  return {
    name: 'theme-boot',
    async buildStart() {
      code = await bundleThemeBoot();
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code)));
      file = `assets/theme-boot-${[...hash.slice(0, 5)].map(b => b.toString(16).padStart(2, '0')).join('')}.js`;
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: file, source: code });
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        if (!html.includes(MARKER)) throw new Error(`theme-boot: ${MARKER} is missing from index.html`);
        // The dev server has no built files (nor our CSP): inline there.
        return html.replace(MARKER, () =>
          ctx.server ? `<script>${code}</script>` : `<script src="/${file}"></script>`,
        );
      },
    },
  };
}
