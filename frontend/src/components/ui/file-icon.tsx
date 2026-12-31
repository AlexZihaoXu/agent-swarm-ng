/** A plain folder or document glyph, shared by the file browsers and chat files. */
export function FileIcon({ directory = false, className }: { directory?: boolean; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={
        className ?? `size-4 shrink-0 ${directory ? 'text-link legacy:text-muted-foreground' : 'text-muted-foreground'}`
      }
    >
      <path d={directory ? 'M3 7V5h6l2 2h10v13H3z' : 'M6 3h8l4 4v14H6zM14 3v5h4M9 12h6M9 16h6'} />
    </svg>
  );
}

const page = 'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7ZM14 2v4a2 2 0 0 0 2 2h4';
const frame = 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z';
// Lucide geometry (ISC), as in icons.tsx.
const GLYPHS = {
  folder:
    'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
  open: 'm6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2',
  plain: page,
  text: `${page}M10 9H8M16 13H8M16 17H8`,
  code: `${page}M10 12.5 8 15l2 2.5M14 12.5l2 2.5-2 2.5`,
  archive: `${page}M9 2v2M9 7v2M9 12v2M7.5 17h3v2.5h-3z`,
  table: `${frame}M12 3v18M3 9h18M3 15h18`,
  image: `${frame}M7 9a2 2 0 1 0 4 0 2 2 0 1 0-4 0M21 15l-3.09-3.09a2 2 0 0 0-2.82 0L6 21`,
  video: `${frame}M7 3v18M17 3v18M3 12h18M3 7.5h4M3 16.5h4M17 7.5h4M17 16.5h4`,
  audio: 'M9 18V5l12-2v13M3 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0M15 16a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
};
const BY_EXTENSION: [RegExp, keyof typeof GLYPHS][] = [
  [/\.(png|jpe?g|gif|webp|svg|ico|bmp|avif|heic|tiff?)$/i, 'image'],
  [/\.(mp4|m4v|mov|webm|mkv|avi)$/i, 'video'],
  [/\.(mp3|m4a|aac|og[ga]|opus|wav|flac)$/i, 'audio'],
  [/\.(zip|t?gz|t?xz|tar|bz2|zst|7z|rar|deb|rpm|jar|whl)$/i, 'archive'],
  [/\.(csv|tsv|xlsx?|ods|parquet)$/i, 'table'],
  [/\.(txt|md|mdx|rst|log|pdf|docx?|odt|rtf|tex)$|^(readme|license|changelog|notice)$/i, 'text'],
  [
    /\.([cm]?[jt]sx?|py|rb|rs|go|java|kts?|swift|c|h|cc|cpp|hpp|cs|php|lua|pl|r|sh|bash|zsh|fish|sql|html?|css|scss|less|vue|svelte|xml|json[cl5]?|ya?ml|toml|ini|cfg|conf|env|lock|desktop|service|gradle|proto|graphql|diff|patch)$|^(dockerfile|makefile|justfile|\.[a-z]+(rc|ignore|config|profile|env))$/i,
    'code',
  ],
];

/** A file's kind by its name, or a folder open or closed: for rows of many kinds of file. */
export function FileKindIcon({
  name,
  folder,
  className,
}: {
  name: string;
  folder?: 'open' | 'closed';
  className?: string;
}) {
  const glyph = folder
    ? folder === 'open'
      ? 'open'
      : 'folder'
    : (BY_EXTENSION.find(([pattern]) => pattern.test(name))?.[1] ?? 'plain');
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      data-glyph={glyph}
      className={className}
    >
      <path d={GLYPHS[glyph]} />
    </svg>
  );
}
