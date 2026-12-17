# UniStudy Typography System

## 1) Inspection (before changes)

- **Current fonts (before):** `Geist` + `Geist_Mono` loaded via `next/font/google` in `frontend/src/app/layout.tsx`; `OpenDyslexic` self-hosted via `@font-face` in `frontend/src/app/globals.css` for the accessibility font toggle. Emoji stack utility existed.
- **Where text was styled:** global base styles + Tailwind utility classes across `frontend/src/app/**` and `frontend/src/components/**`; no Tailwind JS config (Tailwind v4 `@theme` tokens in `frontend/src/app/globals.css`).
- **Brand palette (kept as-is):** UPSA Deep Navy `#00004E` (hsl 240 100% 15%), UPSA Gold `#D89A06` (42 95% 43%), White `#FFFFFF`, subtle surfaces `#FEF8E7`, `#F0F3F9`, dark surfaces `#040416`/`#0A0A28`. No new brand colors introduced.
- **Language/glyph needs:** English + Ghana/UPSA context. Must safely render `₵` (U+20B5), Akan letters `Ɛ` (U+0190), `Ɔ` (U+0186), `ɛ` (U+025B), `ɔ` (U+0254), and common accented Latin.

## 2) Type system (roles) — chosen for UniStudy (academic/professional)

| Role | Font | Use | Rules |
|---|---|---|---|
| Display headings | **DM Serif Display** (400) | Page titles, section titles, hero/marketing headings | Serif only for headings/titles. **No bold serif**. Hierarchy by size/role. |
| Editorial italic | **Source Serif 4** (italic 400/500) | Feature-card descriptions, appreciation/quote messages only | Max 2 sentences; never for forms/errors/tables/settings/nav; no letter-spacing. |
| Accent script | **Caveat** (500/600) | Greetings, promotions, emotional highlights only | **>= 32px**, **one per screen max**, never for information needed to act. Gold/light accent only on dark surfaces; on light surfaces use navy/darkened text (not gold script for body meaning). No letter-spacing. |
| Interface sans | **Inter** (variable) | Navigation, stats, buttons, forms, tables, money, times, body/UI | Default UI voice. **Tabular numerals** for money/stats/times/tables (`tnum` + `tabular-nums`). |
| Mono | **Geist Mono** | Code/technical labels/shortcuts | Technical only. |

### Voice limit
- Max **3 voices per screen**. Typical: Display + Sans (+ Editorial *or* Accent only when appropriate).

## 3) Tokens (Tailwind v4 / CSS variables)

Defined in `frontend/src/app/globals.css` (`@theme` + base/utilities):

- Families: `--font-sans` (Inter stack), `--font-display` (DM Serif Display stack), `--font-editorial` (Source Serif 4 italic stack), `--font-accent` (Caveat stack), `--font-mono`.
- Scale: `--text-display-1` `clamp(2rem,4.8vw,3.5rem)`, `--text-display-2` `clamp(1.625rem,3.6vw,2.5rem)`, `--text-display-3` `clamp(1.375rem,2.6vw,1.875rem)`, body/ui sizes.
- Line heights: `--leading-tight` 1.1, `--leading-snug` 1.3, `--leading-normal` 1.6.
- Utilities: `.type-display-1/2/3`, `.type-editorial`, `.type-accent`, `.font-display`.
- Base behavior: body uses Inter + `tnum`; `h1,h2,.font-display` use display serif (weight 400); `h3` uses sans semibold; tables/time/numbers tabular.

## 4) Surface map (where voices appear)

| Surface | Allowed voices | Notes |
|---|---|---|
| Marketing hero/section titles | Display + Sans (+ optional Accent highlight, 1 max) | Accent never carries required action info. |
| Feature cards | Sans + Editorial italic (description only, <=2 sentences) | No script/italic for CTAs or metadata. |
| Dashboard pages | Display (page title) + Sans | Stats/money/time in Sans tabular numerals. |
| Navigation (desktop sidebar, mobile dock/sheet, admin) | Sans only | Clear labels, no serif/script. |
| Forms, settings, tables, errors, validation | Sans only | No script, no editorial italic. |
| Billing/money (`₵`) | Sans tabular numerals only | Currency glyph stays in Inter/sans fallback. |

## 5) Accessibility & glyph notes

- **Contrast (brand palette):** Navy `#00004E` on white = very high contrast (passes WCAG AA/AAA for text). White on navy passes. Muted text uses existing muted tokens. **Caution:** UPSA Gold `#D89A06` on white is decorative-accent level and can fail 4.5:1 for normal body text; gold is used for accents/icons/borders and existing gold-text badge pattern uses darkened gold `#8C6404` on light wash (per brand rule). No new colors added; avoid gold body text on light backgrounds.
- **Glyph coverage / safety:** Inter (latin + latin-ext) is the UI/data font and is used for `₵`, Akan letters (Ɛ/Ɔ/ɛ/ɔ), accents, numbers, forms, tables. Display/editorial/accent fonts are not used for currency, forms, tables, or data-critical strings; if a glyph is missing in decorative fonts, fallback stays readable (sans/serif system fallbacks configured). 
- **Numerals:** tabular lining numerals enabled globally for UI/data contexts.
- **Reduced motion:** existing reduced-motion handling preserved.
- **Dyslexia font:** existing OpenDyslexic toggle remains functional (overrides text faces as before).

## 6) Font loading / budget

- Self-hosted via `next/font` (no runtime third-party font CSS requests).
- Subsets: `latin`, `latin-ext` for Inter/DM Serif Display/Source Serif 4/Caveat. Geist Mono latin.
- `display: swap` on all; size-adjust fallbacks enabled (`adjustFontFallback: true`).
- Preload only critical: Inter + DM Serif Display preloaded; Source Serif 4/Caveat/mono not preloaded.
- Weights kept minimal: DM Serif 400; Source Serif italic 400/500; Caveat 500/600; Inter variable.

## 7) Licence

- DM Serif Display, Source Serif 4, Caveat, Inter, Geist Mono: Google Fonts / SIL Open Font License (OFL) as distributed via next/font/google.
- OpenDyslexic: existing project asset/license (unchanged).
