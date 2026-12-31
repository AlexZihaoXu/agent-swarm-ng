# Appearance

**Settings → Appearance** chooses how the dashboard looks. The choice is kept in this browser (`localStorage`, key `appearance`), so a phone and a computer can differ, and applies at once in every open tab.

- **Theme:** **Default** (warm grays with blue), **Neutral** (plain grays), **Black** (true black in the dark), or **Legacy**, the look before the redesign.
- **Color mode:** System (the default: follows the device), Light or Dark. Also in the account menu at the foot of the sidebar.
- **Accent:** the theme's own, a ready-made colour, or any other. It colours the main buttons, links, switches, your own chat bubbles and focus rings; text on it and links in it are adjusted until they are readable.
- **Reset appearance** goes back to System and Default.

Legacy is always dark, has its own colours, and keeps the header across the top.

The design system comes from [home-inference-cluster-v1](https://github.com/AlexZihaoXu/home-inference-cluster-v1) (MIT, Copyright (c) 2026 Alex Xu). Chats stay bubble chats on both sides, unlike there.

## Layout

On wide screens a sidebar holds the organization switcher, the main tabs, the chats (on every page, so any agent and its live state is one click away) and, at the foot, who is signed in (a menu with light or dark, Settings and signing out) and the Settings gear. Its right edge resizes it; the button at its top left folds it down to icons. Both are remembered per browser. Phones have a slim top bar and a floating bar of tabs at the bottom in every theme.

## How it works

- `frontend/src/lib/theme.ts` has the themes and turns a choice into CSS variables; `lib/color.ts` finds readable shades. `theme.test.ts` checks every theme's contrast in both modes with ordinary and nasty accents.
- `frontend/src/theme-boot.ts` applies the choice before the first paint, so no page opens in the wrong theme. The CSP allows only scripts from our own origin, so `theme-boot-plugin.ts` builds it as a small file of its own that `index.html` loads in the head.
- `lib/appearance.ts` reads, saves and applies the choice in the running app and follows the device and other tabs.
- `styles.css` maps the variables to Tailwind colours and has what does not depend on the theme: status colours (`success`, `warning`, `info`, `violet`, `live`), charts and shapes (`rounded-control`, `rounded-card`), each for light, dark and Legacy.

## Rules for new UI

- Use the tokens (`bg-card`, `bg-popover`, `text-muted-foreground`, `text-destructive`, `bg-bubble-own`, …), never a fixed colour, except on surfaces that are dark in every theme: terminals, desktops, media viewers.
- Surfaces are flat with hairline borders; shadows only under what floats. The `ao-*` lighting paints in Legacy only.
- `legacy:` styles something for Legacy alone, `dark:` for dark themes. Both looks share one DOM, so changing theme never reloads a page.
- Motion is short and plain: opacity and a few pixels of movement (120–240 ms), never blur or a scaled page. One thing moves at a time: a tab's page fades in as one piece (`lib/tab-entrance.ts` quiets what mounts with it). Entrances end at no transform (`backwards`, not `both`). Menus use `.menu-motion`, dialogs `.dialog-motion`, backdrops `.overlay-motion`, side panels `.panel-motion` with `.panel-room` on the page beside them (`styles.css`). To animate `scale-*` or `translate-*`, list `scale` or `translate` in the transition, not `transform`. In vertical lists (the sidebar, chats, topics, terminals, the Settings menu) each row colours itself, so hover turns into selected in place; a highlight only slides in a row of side-by-side choices, which have no hover background. Everything stops with reduced motion.
- Colours of actions: red deletes for good, amber (`warning`) stops something that can be started again (Power off, Update), the accent is everything else.
- Adding a theme: one entry in `PRESETS`.

## Settings

Settings (`frontend/src/components/settings.tsx`) is a menu of pages in four groups (You, Connections, Swarm, Access and logs) beside the page itself.

- **Every page has an address**, `/settings/<page>` (`SETTINGS_PAGES` in `lib/dashboard-location.ts`), so Back, Forward and reload keep it; `/settings` alone shows Account. Old links (`/settings#security`) lead to the page. Swarm Knowledge and the logs are pages like the others, with the menu beside them.
- **Edits survive**: every page with settings stays mounted while others show. A component that has a draft calls `useUnsaved(page, dirty)`, and the menu marks its page with a dot.
- **Search** goes over the names of all pages and of the settings in them (headings, labels, `data-setting`), and opens the page at the setting.
- **Phones**: `/settings` is the menu, an entry opens its page, and the way back is at the top left. In Knowledge it leads one topic up.
- **Legacy** keeps one long column; `/settings/<page>` scrolls to the section, and Knowledge and the logs are pages of their own with Back to settings.

Parts to use on these pages and in other settings:

- `ScrollList` (`components/ui/scroll-list.tsx`) around a list or table that can grow. Past about ten rows it scrolls inside, keeps the table header, fades out where there is more and can be scrolled with the keyboard. Short lists are just themselves, and on phones and in Legacy the page scrolls. Keep the row to add one and Save outside it.
- `NumberField` (`components/number-field.tsx`) for a whole number: name and range at the left, a control as wide as its largest value at the right, with the unit inside. `stacked` puts the control under the name.
- `settingsSaveBar` (`lib/styles.ts`) for Save and Discard under a long page: in view while there is something to save.
