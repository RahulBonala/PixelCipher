# Design review

The interface was redesigned and then reviewed from the user's side in repeated rounds until no findings remained. Each round used the critique, UX copy, accessibility, design-system, and code-review checklists, followed by the browser test suite.

## Why the previous version read as generic

- A graphite background with a single mint accent, with every element in an 8 px rounded box. This is the default look of generated dashboards.
- No visible title on the workspace, and five accent-coloured links competing with the main button.
- After encoding, **Encode message** stayed the filled button while **Download PNG**, the next step, was an outline button.
- A checkerboard behind an opaque photo, which looked like a rendering bug, and a letterboxed image far from its label.
- The Encode and Decode switch shared the site navigation bar with a duplicate **Workspace** link.
- A CSS-drawn file icon that resembled a broken image, a recovered message set in letter-spaced monospace, and an uppercase "eyebrow" label.

## Decisions

| Area | Decision | Reason |
|---|---|---|
| Palette | Paper and ink, with one cobalt accent reserved for state: focus, progress, the hidden bit, success. Dark mode follows the system setting. | The photo should be the only colourful thing on screen. |
| Layout | A full-height tool panel beside a neutral image area. No floating cards. | It reads as a tool, not a dashboard template. |
| Image frame | Takes the picture's own proportions using container query units. The label, shadow, and transparency checkerboard sit on the image itself. | Labels stay attached to what they describe. The checkerboard only appears where pixels are transparent. |
| Actions | One filled button per state. After encoding, **Download PNG** is filled and **Encode message** becomes outlined. | The emphasis follows the next step. |
| Steps | Numbered fields (1 Image, 2 Message, 3 Key). The numbers come from CSS counters on the row, outside the label. | Shows the sequence without changing accessible names. Decode renumbers to two steps automatically. |
| Capacity | A hairline meter inside the bottom edge of the message box. | Shows how full the image is without adding another rule to the layout. |
| Copy | "User Paste" became **Paste key**. The wrong-key error now says how to fix it. Hints are shorter. Decode has its own intro line. | Clear and specific. Every message says what happened and what to do next. |

## Accessibility (WCAG 2.1 AA, plus 2.2 AA target size)

- Field and control borders were 1.34:1 in light mode and 1.27:1 in dark mode, which fails 1.4.11. The `--field` token now gives 3.3:1 in light mode and 3.5:1 in dark mode against the panel.
- All text pairs pass 4.5:1 in both themes. The lowest is muted text on the image area in light mode, at 5.08:1.
- The phone layout hides the panel heading visually but keeps it for screen readers. It used to be removed from the accessibility tree.
- Text buttons are at least 24 px tall.
- An invalid field that has focus shows an error-coloured ring rather than the accent ring.
- axe finds no violations in either theme, at 1440 px and 390 px, in the encode, encoded, wrong-key, recovered, and How it works states.

## Design system

- All colour, type, space, radius, shadow, and motion values are tokens on `:root`. The type scale is 12, 13, 14, 15, 16, 20, 24, and a fluid display size. It used to have 11 ad hoc sizes.
- The only literal colours left are the two example swatches on How it works. They show the exact red 180 and red 181 that the text describes.
- The canvas animations read `--fx-rgb` and `--stage`, so they follow the theme.

## Verification

- `npm test`: 10 passed.
- `npm run test:browser`: 16 passed in Chromium, Firefox, and WebKit. This includes layout at 320 to 1440 px, keyboard order, offline encode and decode, and axe.
- The suite found a 4 px horizontal overflow at 320 px, caused by the site navigation. It was fixed and the suite was run again.
