import { useId, useState, type ReactNode } from 'react';
import * as RadioGroup from '@radix-ui/react-radio-group';
import { Button } from '@/components/ui/button';
import { resetAppearance, setAppearance, useAppearance } from '@/lib/appearance';
import { parseHex } from '@/lib/color';
import { settingsAbout, settingsFlat, settingsHead, settingsHeadText } from '@/lib/styles';
import { presetById, PRESETS, SWATCHES, tokens, type Mode, type Preset, type PresetId } from '@/lib/theme';
import { cn } from '@/lib/utils';

// Settings → Appearance (docs/appearance.md). The pickers and previews follow home-inference-cluster-v1's (MIT).

const MODES: { id: Mode; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];
const ABOUT: Record<PresetId, string> = {
  default: 'Warm and quiet',
  neutral: 'Plain grays, blue accent',
  black: 'True black in the dark',
  legacy: 'The look before the redesign',
};
const OWN = 'own';
const SELECTED = 'outline-2 -outline-offset-2 outline-solid outline-ring';
const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** The app in miniature, in a theme's colours: its navigation, both sides of a chat, the message box. */
function Preview({ preset, dark, accent }: { preset: Preset; dark: boolean; accent: string | null }) {
  const t = tokens(preset, dark, accent);
  const line = (width: string) => (
    <span className="block h-[3px] rounded-full opacity-55" style={{ width, background: t['muted-foreground'] }} />
  );
  return (
    <span
      aria-hidden="true"
      className={cn('absolute inset-0 flex overflow-hidden', preset.legacy && 'flex-col')}
      style={{ background: t.background }}
    >
      {preset.legacy ? (
        <span className="flex h-[11px] items-center justify-center" style={{ background: t.sidebar }}>
          {line('35%')}
        </span>
      ) : (
        <span className="flex w-[26%] flex-col gap-[5px] px-[5px] pt-2" style={{ background: t.sidebar }}>
          {line('100%')}
          {line('70%')}
          {line('85%')}
        </span>
      )}
      <span className="flex flex-1 flex-col gap-1 p-[7px]">
        <span className="block h-[7px] w-[55%] rounded-full" style={{ background: t.muted }} />
        <span className="ml-auto block h-[7px] w-[45%] rounded-full" style={{ background: t.primary }} />
        <span
          className="mt-auto flex h-[11px] items-center justify-end rounded-full border pr-[2px]"
          style={{ background: t.card, borderColor: t.border }}
        >
          <span className="block size-[6px] rounded-full" style={{ background: t.primary }} />
        </span>
      </span>
    </span>
  );
}

/** One picture to choose: a miniature with its name under it. */
function Choice({
  value,
  label,
  note,
  children,
}: {
  value: string;
  label: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <RadioGroup.Item
      value={value}
      aria-label={label}
      className="group/choice flex min-w-0 flex-col gap-2 text-left text-sm outline-none"
    >
      <span className="relative block h-[72px] w-full overflow-hidden rounded-[10px] border border-border ring-ring group-focus-visible/choice:ring-2">
        {children}
        <span className="absolute inset-0 rounded-[9px] border-2 border-ring opacity-0 transition-opacity duration-150 group-data-[state=checked]/choice:opacity-100 motion-reduce:transition-none" />
      </span>
      <span>
        <span className="block text-muted-foreground group-data-[state=checked]/choice:font-medium group-data-[state=checked]/choice:text-foreground">
          {label}
        </span>
        {note && <span className="block text-xs text-muted-foreground">{note}</span>}
      </span>
    </RadioGroup.Item>
  );
}

/** Any colour: the browser's picker behind the dot, or typed as hex. */
function CustomAccent({ color, selected }: { color: string; selected: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const apply = (text: string) => {
    const hex = parseHex(text);
    if (hex) setAppearance({ accent: hex });
    return Boolean(hex);
  };
  return (
    <span
      className={cn(
        'flex h-8 items-center gap-2 rounded-full border border-input pl-2 pr-3 focus-within:ring-2 focus-within:ring-ring',
        selected && SELECTED,
      )}
    >
      <span className="relative size-4 shrink-0 rounded-full border border-foreground/25" style={{ background: color }}>
        <input
          type="color"
          aria-label="Pick a custom accent color"
          value={color}
          onChange={event => {
            setDraft(null);
            apply(event.target.value);
          }}
          className="absolute -inset-2 size-8 cursor-pointer opacity-0"
        />
      </span>
      <input
        type="text"
        aria-label="Custom accent color as hex"
        value={draft ?? color.toUpperCase()}
        maxLength={7}
        spellCheck={false}
        autoComplete="off"
        onChange={event => {
          setDraft(event.target.value);
          // The short form (#c75) may be the start of a longer one: it applies on leaving the field.
          if (event.target.value.trim().length >= 6) apply(event.target.value);
        }}
        onBlur={() => {
          if (draft !== null) apply(draft);
          setDraft(null);
        }}
        className="w-[4.5rem] bg-transparent font-mono text-xs outline-none"
      />
    </span>
  );
}

/** Settings → Appearance: theme, light or dark, accent. Saved in this browser. */
export function AppearanceSettings() {
  const id = useId();
  const { mode, preset: presetId, accent, dark, legacy } = useAppearance();
  const preset = presetById(presetId);
  const own = (dark ? preset.dark : preset.light).accent;
  const custom = accent !== null && !SWATCHES.some(swatch => swatch.color === accent);
  return (
    <section id="appearance" aria-labelledby={`${id}-title`} className="space-y-4">
      <div className={settingsHead}>
        <div className={settingsHeadText}>
          <h3 id={`${id}-title`} className="text-lg font-semibold">
            Appearance
          </h3>
          <p className={settingsAbout}>How the dashboard looks. Saved in this browser.</p>
        </div>
        <Button variant="outline" size="sm" className="min-h-11 sm:min-h-0" onClick={resetAppearance}>
          Reset appearance
        </Button>
      </div>
      <div className={cn(settingsFlat, 'space-y-6')}>
        <div className="space-y-3">
          <p data-setting id={`${id}-theme`} className="text-sm font-medium">
            Theme
          </p>
          <RadioGroup.Root
            aria-labelledby={`${id}-theme`}
            value={presetId}
            onValueChange={value => setAppearance({ preset: value as PresetId })}
            className="grid grid-cols-2 gap-3 sm:grid-cols-4"
          >
            {PRESETS.map(item => (
              <Choice key={item.id} value={item.id} label={item.name} note={ABOUT[item.id]}>
                <Preview preset={item} dark={dark} accent={null} />
              </Choice>
            ))}
          </RadioGroup.Root>
        </div>
        {legacy ? (
          <p className="text-sm text-muted-foreground">Legacy is always dark and has its own colors.</p>
        ) : (
          <>
            <div className="space-y-3">
              <p data-setting id={`${id}-mode`} className="text-sm font-medium">
                Color mode
              </p>
              <RadioGroup.Root
                aria-labelledby={`${id}-mode`}
                value={mode}
                onValueChange={value => setAppearance({ mode: value as Mode })}
                className="grid grid-cols-3 gap-3 sm:grid-cols-4"
              >
                {MODES.map(item => (
                  <Choice key={item.id} value={item.id} label={item.label}>
                    <Preview preset={preset} dark={item.id === 'dark'} accent={accent} />
                    {item.id === 'system' && (
                      <span className="absolute inset-0 [clip-path:inset(0_0_0_50%)]">
                        <Preview preset={preset} dark accent={accent} />
                      </span>
                    )}
                  </Choice>
                ))}
              </RadioGroup.Root>
            </div>
            <div className="space-y-3">
              <div>
                <p data-setting id={`${id}-accent`} className="text-sm font-medium">
                  Accent
                </p>
                <p className="text-xs text-muted-foreground">Buttons, links, your messages and selected things.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <RadioGroup.Root
                  aria-labelledby={`${id}-accent`}
                  value={accent === null ? OWN : custom ? '' : accent}
                  onValueChange={value => setAppearance({ accent: value === OWN ? null : value })}
                  orientation="horizontal"
                  className="flex flex-wrap items-center gap-2.5"
                >
                  <RadioGroup.Item
                    value={OWN}
                    className={cn(
                      'flex h-8 items-center gap-2 rounded-full border border-border pl-2 pr-3 text-xs hover:bg-accent',
                      FOCUS,
                      accent === null && SELECTED,
                    )}
                  >
                    <span aria-hidden="true" className="size-3.5 rounded-full" style={{ background: own }} />
                    Theme’s own
                  </RadioGroup.Item>
                  {SWATCHES.map(swatch => (
                    <RadioGroup.Item
                      key={swatch.color}
                      value={swatch.color}
                      aria-label={swatch.name}
                      title={swatch.name}
                      className={cn(
                        'flex size-7 items-center justify-center rounded-full',
                        FOCUS,
                        accent === swatch.color && SELECTED,
                      )}
                    >
                      {/* Selected, the dot shrinks to leave a gap inside the ring. */}
                      <span
                        aria-hidden="true"
                        className={cn(
                          'rounded-full transition-[width,height] duration-150 motion-reduce:transition-none',
                          accent === swatch.color ? 'size-4' : 'size-full',
                        )}
                        style={{ background: swatch.color }}
                      />
                    </RadioGroup.Item>
                  ))}
                </RadioGroup.Root>
                <CustomAccent color={accent ?? own} selected={custom} />
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
