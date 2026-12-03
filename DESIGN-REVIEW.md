# Design review

The interface was reviewed from the user's side and fixed in repeated rounds until a full pass found nothing. The design system those rounds produced is in [DESIGN.md](DESIGN.md).

## Skills used

| Skill | Used for |
|---|---|
| VectorLab `ux-audit` and its domain checklists (anti-slop, spacing, typography, colour-palette, viewports, page-patterns, forms, keyboard, icon-buttons, verbs, errors, labels, loaders, empty-states, motion, reduced-motion) | Hard-rule pass or fail on every screen |
| `frontend-design` | Checking the look against the common signs of generated design |
| `website-design:web-review`, `ui-design-review:ui-review` | Reviewing the rendered pages at 375, 768, 1280 and 1440 px in both themes |
| `website-design:web-design-system` | Writing DESIGN.md |
| `ui-design-review:ui-polish` | Fixing within the system, then checking the result rendered |
| `design-skills:accessibility-audit`, `design-skills:ux-writing`, `humanizer` | WCAG 2.2 AA, interface copy, and the How it works prose |
| `design:design-critique`, `design:ux-copy`, `design:accessibility-review`, `design:design-system`, `engineering:code-review` | The first round |
| `superpowers:verification-before-completion` | No claim without a fresh run |

Not applicable: surfaces and transitions (there are no dialogs or drawers), and defaults (saving drafts would store secret messages in the browser).

## First round

- Replaced the generated-looking graphite and mint theme. Fixed the hierarchy so the next step is the filled button. Fixed the image frame and moved the mode switch into the panel.
- Raised field borders from 1.3:1 to over 3:1 contrast. Renamed "User Paste" to "Paste key". Fixed a 4 px overflow at 320 px.

## Second round (hard-rule failures)

| Rule | Was | Now |
|---|---|---|
| Common signs of generated design | Warm cream background, tinted near-black dark mode, monospace data labels, a "→" on a label, "·" in page titles | Neutral photo-tool greys, sans labels, plain titles |
| Typography | Weights up to 700, sizes 13 and 15 px, article line height 1.7 | Weights 400 and 600, sizes 12, 14 and 16 px plus headings, line height 1.6 |
| Spacing | 18, 14, 10, 6, 9, 28 and 3 px values; article lines up to about 100 characters | 4 and 8 px scale; article lines at most 75 characters |
| Colour and depth | Shadows up to 0.12 alpha, raised items without borders, the format table without a frame | Shadows under 0.08 with 1 px borders; table in a bordered frame |
| Viewports | Five breakpoints; tabs, links and toggles under 44 px | One breakpoint at 768 px; every target at least 44 px |
| Forms and labels | Checked only on submit, error far below the field, placeholders as instructions, hidden result label, required fields unmarked, no warning before leaving | Checked when leaving a field, error under the field, no placeholders, visible label, "All fields are required", leave warning for an unsaved message |
| Motion | Page-open animated `filter` for 760 ms; the meter animated `width`; 120 ms durations | Canvas reveal on the photo only; the meter scales; 150 ms token |
| Loaders, empty states, errors, icon buttons | No 100 ms delay, an empty state without a heading or button, four errors without a next step, toggle without a tooltip | All added |

## Third round (requested changes)

| Request | Change |
|---|---|
| Keep the image quality when the message is added | The cover is no longer pixelated. Only the lowest bit of each colour value changes, so the encoded PNG looks the same as the original. A unit test and a browser test compare every pixel. |
| Show the result where no scrolling is needed | The Encode and Decode results moved from the bottom of the panel to a band at the top of the image area. A browser test checks that the band sits above the image and is in view. |
| Depixelate on decode and fill the message box | The decode animation now ends on the sharp image itself, not a softened copy, and the recovered text fills the box in the band. |
| Make the screen, logo, tab icon and Vercel icon match | The tab icon was still the mint mark from the first design. One `mark.svg` now drives the header logo, the tab icon, the home-screen icon and `favicon.ico`. A test checks that both pages use it. |

## Fourth round (privacy)

| Request | Change |
|---|---|
| Show the recovered message below Decode message, as before | Moved back into the panel under the button; the Encode result stays above the image. |
| Never show the recovery key | Always masked, no reveal (eye) control in Encode or Decode, Generate key and Paste key keep it masked, and Copy is the only way out. A blocked clipboard no longer selects the key on screen. |
| Hide the message after encoding | The text is erased from the page and replaced with dots and Write a new message. |
| Keep the key and message out of the network tab | Nothing is sent after the page loads. A browser test records every request in both sessions and fails if the key or message appears in any URL, header, or body. |

Any uploaded image works, not only the sample. Twelve kinds of image went through the real interface in Chromium, Firefox and WebKit (36 runs): a phone portrait JPEG, a JPEG with an EXIF rotation tag, a 4000 × 3000 photo at the 12-megapixel limit, a 4096 × 1024 panorama, a 2048 × 2048 PNG, a PNG with transparent and half-transparent areas, WebP, grayscale, palette, 16-bit and CMYK images, and a 64 × 64 PNG. Every run encoded, downloaded and decoded in a fresh session to the exact message, the download matched the upload pixel for pixel except the lowest bit with alpha unchanged, and the image frame matched the picture's proportions. Images over the limits (5000 px wide, over 16 MB, or not an image) are refused with a message that says what to choose, and the previous image stays loaded.

## Fifth round

| Request | Change |
|---|---|
| Fix the Content Security Policy error | The error was the Vercel Toolbar script being blocked. The toolbar is turned off for the project; the policy is unchanged. |
| Adapt to every size; do not show the decode steps over the image | The steps are no longer drawn at any size (they stay for screen readers). The panel's result heading now wraps, which fixes Copy message being cut off and the message box spilling under the image at 768 px (iPad Mini). Checked on 12 sizes from 344 px phones to 2560 px desktops, tablets in both orientations, in light and dark: no sideways scrolling and nothing spilling out of the panel. |
| Do not keep an earlier decode after a new encode | A new encode wipes Decode: image, key, recovered text, errors, and timers. |
| Animate the key field when Generate key replaces a key | A 300 ms flash and slide-in, skipped under reduced motion, plus an announcement that the key was replaced. |
| Clear the decode page 15 seconds after decoding, with a timer | Countdown with a bar, Keep 15 s longer, and Clear now; then a reload into an empty Decode. |

## Sixth round

The same five requests came back with screenshots from the build before the fifth round. Retested on current `main` at 768 × 1024 (iPad Mini), 1024 × 768, 820 × 1180, 375 × 667 and 1440 × 900 with a portrait image: the steps are never drawn, nothing spills out of the panel, a new encode empties Decode, Generate key plays its flash and slide-in, and the countdown runs. One gap remained:

| Request | Change |
|---|---|
| Adapt to every size | At 1024 × 768 and 375 × 667 the recovered message and its countdown ended below the fold. After decoding, the whole result now scrolls into view, not just its heading. A browser test checks both sizes. |
| Say the page reloads and nothing is saved | The countdown now reads “This page reloads in 15 s and clears the image, key, and message. Nothing is saved.” |
| Fix the Content Security Policy error | Unchanged: the policy stays strict. Vercel adds the Toolbar script only for people signed in to Vercel, so visitors never request it. If it still appears, turn the Toolbar off in the project settings or in the Toolbar's own menu. |

## Evidence from the final pass

- Unit tests: 10 passed. Browser suite: 16 passed in Chromium 149, Firefox 151 and WebKit 26.5 (layout from 320 to 1440 px, keyboard order, offline encode and decode, axe).
- axe with WCAG 2.2 AA rules: 0 violations in every state (encode, error after leaving a field, encoded, empty Decode, wrong key, recovered, How it works) at 375 and 1280 px, and in the start state and How it works at 768 and 1440 px, in light and dark.
- Measured on the rendered page: no horizontal overflow at any width, weights 400 and 600 only, no text under 12 px, field values at 16 px, every tap target at least 44 px, article lines at most 75 characters.
