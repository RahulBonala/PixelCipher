# PixelCipher design system

PixelCipher hides an encrypted message in a photo. People use it to send a private note inside a picture and to read one they received. The one job of the main page is to encode or decode, so it follows the Form pattern (page variant). How it works is an article page.

The direction comes from the product, not from a survey of other sites: no reference library was connected when it was set. Photo tools show pictures on neutral grey so the interface does not tint them, and this site does the same. The photo is the only colour on screen; the interface stays quiet around it. The one moment of motion nobody triggers is the sample photo resolving from coarse pixels on first load.

Every value below is a CSS variable on `:root` in `public/styles.css`. Pages use the names, never raw values.

## Colour

Roughly 60% canvas, 30% panel, and under 10% accent, measured on screenshots at 1280 px.

| Token | Light | Dark | Role |
|---|---|---|---|
| `--canvas` | `#e3e3e3` | `#1d1d1d` | Page background and the image area (L0) |
| `--canvas-check` | `#d9d9d9` | `#232323` | Transparency checkerboard behind images |
| `--panel` | `#fafafa` | `#262626` | Tool panel, header, article page (L1) |
| `--surface` | `#ffffff` | `#303030` | Inputs, selected tab, table body |
| `--line` | `#dcdcdc` | `#3a3a3a` | Hairlines and L1 borders |
| `--field` | `#7a7a7a` | `#858585` | Control boundaries, at least 3:1 on every background |
| `--text` | `#1a1a1a` | `#ededed` | Body text and headings |
| `--muted` | `#575757` | `#ababab` | Hints, counts, secondary text (at least 5.6:1) |
| `--accent` | `#2446d4` | `#8ea4ff` | Links, focus, progress, success, the hidden bit |
| `--ink` | `#1a1a1a` | `#ededed` | The one filled button per state |
| `--error` | `#b3261e` | `#ff8a7a` | Error text and invalid field borders |

## Typography

Atkinson Hyperlegible Next for everything, and Atkinson Hyperlegible Mono only where characters must line up or be told apart: the recovery key and the bit example. Its letterforms keep `l`, `1`, `I`, `0` and `O` distinct, which matters for a key someone has to type exactly.

| Token | Size | Line height | Use |
|---|---|---|---|
| `--fs-meta` | 12 px | 1.2 to 1.3 | Image label, step numbers, byte map |
| `--fs-secondary` | 14 px | 1.5 | Labels, hints, counts, navigation |
| `--fs-body` | 16 px | 1.5 (1.6 in articles) | Field values, buttons, body text |
| `--fs-h3` | 20 px | 1.25 | Article section headings, lede |
| `--fs-h2` | 24 px | 1.2 | Panel heading |
| `--fs-display` | 32 to 40 px | 1.1 | Article title |

Two weights: 400 and 600. Sentence case everywhere. Article lines run to at most 75 characters.

## Space, shape, depth, motion

- Space: 4 px for small gaps and 8 px multiples for layout (`--s-1` 4, `--s-2` 8, `--s-3` 12, `--s-4` 16, `--s-6` 24, `--s-8` 32, `--s-12` 48, `--s-16` 64).
- Radius: 4 px for chips, 6 px for controls, 8 px for frames, and full for pills.
- Depth: a 1 px border first, then a soft shadow under 0.08 alpha in light mode. Dark mode uses a top-edge highlight instead of glow.
- Motion: 100, 150, 200 and 300 ms only. Controls change colour over 150 ms, and the capacity meter scales over 150 ms. Under reduced motion nothing moves.
- Targets: every control is at least 44 by 44 px. Fields and buttons are 48 px tall.
- Breakpoints: one, at 768 px. Below it the image sits above a single column.

## Components

- Buttons: one filled ink button per state. **Encode message** is filled until the PNG exists, then **Download PNG** takes over and Encode becomes outlined. Secondary buttons are outlined in `--field`. Text buttons use the accent and extend their tap area to 44 px.
- Fields: visible labels, no placeholders, and the step number on the row outside the label. A field is checked when the person leaves it, never while they type. The error appears directly under that field, and typing clears it. The recovery key field is always masked and has no reveal control; its only action is **Copy**. After encoding, the message is erased and a masked view with **Write a new message** takes its place.
- Mode tabs: a segmented control. The selected tab gets a surface fill and a `--field` border.
- Image frame: matches the picture's proportions and shows the image at full quality. Encoding changes only the lowest bit of each colour value, so the encoded PNG looks the same as the original. A label in the corner says Original or Encoded PNG (hidden on phones, where it would cover the small preview).
- Empty state: a heading, one sentence and a **Choose image** or **Choose PNG** button.
- Results: the Encode result is a band at the top of the image area, in view the moment encoding finishes, with no scrolling at 1280 × 720 and up, 390 × 844 and 375 × 812. It shows a check mark, **Message encoded**, one line of guidance, **Open in Decode**, **Download PNG** and **Copy key**. The Decode result sits in the panel directly below **Decode message**: **Message recovered**, **Copy message**, the recovered text, and a countdown with a shrinking bar, **Keep 15 s longer** and **Clear now**. When it ends, the page reloads into an empty Decode. Decode progress is never drawn over the image; the three steps stay available to screen readers.

## Logo

One file, `public/assets/mark.svg`: a dark rounded tile (`#1a1a1a`) holding a 2 × 2 grid of squares, three light (`#ededed`) and the bottom-right one in the dark-mode accent (`#8ea4ff`). The tile keeps it visible on light and dark tab bars alike. The header shows that same file, and the PNG sizes (`mark.png` 32 px, `mark-180.png` for home screens, `favicon.ico` 16 to 48 px) are rendered from it, so the header, browser tab, home screen and Vercel dashboard all match. Change the SVG and re-render the PNGs together, never one alone.

## Documented exceptions

- The encode, decode and first-load animations are drawn on canvas over the image and run on their own timings (up to about a second), because they show work that is really happening. Decode ends by depixelating into the sharp image itself. CSS on the page itself animates only colour, border, shadow and the meter's transform.
- Generate key, when it replaces a key, plays a 300 ms flash and slide-in on the masked field (opacity and transform only), skipped under reduced motion.
- Optical offsets off the 4 px grid: a -10 px block margin that extends text buttons to a 44 px tap area without moving the layout, a 1 px inset that keeps the meter inside the field border, 1 to 2 px hairline gutters in the bit example and byte map, and the drawn geometry of the eye icon and check mark.
- The typed message is not saved between visits: storing secrets in the browser would defeat the product. Leaving the page with an unsaved message shows the browser's leave warning instead.
- The two swatches on How it works use the literal colours red 180 and red 181, because the text describes those values.
