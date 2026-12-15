---
name: Ethereal Reverie
colors:
  surface: '#fcf8ff'
  surface-dim: '#dcd6f8'
  surface-bright: '#fcf8ff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f6f1ff'
  surface-container: '#f0ebff'
  surface-container-high: '#eae5ff'
  surface-container-highest: '#e4dfff'
  on-surface: '#1b1831'
  on-surface-variant: '#474554'
  inverse-surface: '#302d47'
  inverse-on-surface: '#f3eeff'
  outline: '#787586'
  outline-variant: '#c8c4d7'
  surface-tint: '#5847d2'
  primary: '#5341cd'
  on-primary: '#ffffff'
  primary-container: '#6c5ce7'
  on-primary-container: '#faf6ff'
  inverse-primary: '#c6bfff'
  secondary: '#94483f'
  on-secondary: '#ffffff'
  secondary-container: '#ff9f93'
  on-secondary-container: '#79342c'
  tertiary: '#544daa'
  on-tertiary: '#ffffff'
  tertiary-container: '#6d66c4'
  on-tertiary-container: '#faf6ff'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#e4dfff'
  primary-fixed-dim: '#c6bfff'
  on-primary-fixed: '#160066'
  on-primary-fixed-variant: '#4029ba'
  secondary-fixed: '#ffdad5'
  secondary-fixed-dim: '#ffb4aa'
  on-secondary-fixed: '#3d0605'
  on-secondary-fixed-variant: '#76312a'
  tertiary-fixed: '#e3dfff'
  tertiary-fixed-dim: '#c5c0ff'
  on-tertiary-fixed: '#140067'
  on-tertiary-fixed-variant: '#413996'
  background: '#fcf8ff'
  on-background: '#1b1831'
  surface-variant: '#e4dfff'
typography:
  display:
    fontFamily: Plus Jakarta Sans
    fontSize: 40px
    fontWeight: '300'
    lineHeight: 48px
    letterSpacing: -0.03em
  headline-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 32px
    fontWeight: '400'
    lineHeight: 40px
    letterSpacing: -0.02em
  headline-lg-mobile:
    fontFamily: Plus Jakarta Sans
    fontSize: 26px
    fontWeight: '400'
    lineHeight: 34px
    letterSpacing: -0.02em
  headline-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 22px
    fontWeight: '500'
    lineHeight: 30px
    letterSpacing: -0.01em
  headline-sm:
    fontFamily: Plus Jakarta Sans
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 24px
    letterSpacing: 0em
  title-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 16px
    fontWeight: '600'
    lineHeight: 22px
    letterSpacing: 0em
  body-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
    letterSpacing: 0em
  body-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
    letterSpacing: 0.01em
  label-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 14px
    fontWeight: '500'
    lineHeight: 18px
    letterSpacing: 0.02em
  label-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.03em
  label-sm:
    fontFamily: Plus Jakarta Sans
    fontSize: 11px
    fontWeight: '600'
    lineHeight: 14px
    letterSpacing: 0.04em
rounded:
  sm: 0.5rem
  DEFAULT: 1rem
  md: 1.5rem
  lg: 2rem
  xl: 3rem
  full: 9999px
spacing:
  gutter: 1rem
  gutter-desktop: 1.5rem
  margin: 1.25rem
  margin-tablet: 2rem
  margin-desktop: 3rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2rem
  space-2xl: 3rem
---

## Brand & Style

This design system evokes a calming, introspective, and luminous atmosphere tailored for dream journaling, nighttime reflection, and emotional mindfulness. It guides users into their subconscious state with tranquil confidence and cosmic serenity.

### Visual Style: Luminous Glassmorphism
The aesthetic blends ambient soft-focus color washes with frosted glass diffusion. Surfaces simulate floating, multi-layered panes of illuminated resin or frosted crystal, characterized by:
- Soft-lit multi-stop atmospheric gradients mimicking dawn, twilight, and celestial skies.
- Translucent frosted glass containers featuring backdrop blur, subtle inner highlights, and ultra-thin luminous borders.
- Floating iconography and pillular form factors that feel weightless, organic, and gentle to touch.
- Subtle inner glows and soft colored drop shadows that make primary touchpoints glow softly rather than cast harsh drop shadows.

## Colors

The color architecture is inspired by twilight mist, warm dawn horizons, and deep violet subconscious states.

### Atmospheric Gradients
- **Aurora Dream Gradient**: A horizontal/angular sweep transition from `#FF9F93` (Warm Dawn Coral) through `#E590CE` (Rosy Violet) into `#6C5CE7` (Luminous Indigo). Used for primary action buttons, key highlights, and background glow orbs.
- **Twilight Mist Canvas**: A delicate background blend ranging from `#F8F7FF` to `#EBE8FC` infused with diffused radial bursts of peach (`#FFEAA7` / `#FFB8B8` at 20% opacity) and lavender (`#A29BFE` at 30% opacity).

### Glass & Surface Tiers
- **Surface Glass Ultra-Light**: `rgba(255, 255, 255, 0.45)` with `backdrop-filter: blur(24px)`.
- **Surface Glass Frosted**: `rgba(255, 255, 255, 0.65)` with `backdrop-filter: blur(32px)`.
- **Surface Interactive Dark**: `#403D58` (Deep Slate Indigo) for high-contrast active pill states and navigation triggers.
- **Glass Border Stroke**: Linear gradient stroke from `rgba(255, 255, 255, 0.7)` to `rgba(255, 255, 255, 0.15)`.

### Mood Tracking Tokens
- **Positive / Joy**: `#A29BFE` / `#8B78FF` (Vibrant Celestial Violet).
- **Neutral / Calm**: `#FFAA7A` (Golden Sand Dawn).
- **Negative / Heavy**: `#FF6584` (Soft Crimson Magenta).
- **Lucid / Insight**: `#6EE7B7` (Luminescent Aquamarine).

### Night Scheme (automatic dark mode + toggle)
The site follows the visitor's system setting (`prefers-color-scheme`) by default and exposes a two-state header toggle (`ThemeToggle`) that pins the opposite scheme via `<meta name="color-scheme">` and `localStorage` (clearing the override when toggled back to match the system). At night the twilight canvas deepens to indigo; glass, pills, shapes and the Aurora accent stay the same. Tokens live in `src/app/globals.css` (`@variant dark`) and are checked for AA by `src/lib/theme/contrast.test.ts`.
- **Surfaces**: `#12101F` (canvas), `#181528` (low), `#211E33` (container), `#2A2740` (high), `#332F4B` (highest), cards `#1C1A2E`.
- **Ink**: `#ECE8FF` (on-surface), `#CBC6DC` (on-surface-variant), `#A9A4C2` (muted), error `#FFB4AB`. Inverse surface `#E6E0FF` on `#2A2740`.
- **Twilight Mist Canvas, night**: `#16132A` to `#0F0D1C`, with the same radial glows at 60% of their day strength.
- **Glass**: `rgba(30, 27, 48, 0.55)` and `rgba(36, 33, 56, 0.78)` with hairline `rgba(255, 255, 255, 0.08–0.12)` borders and black ambient shadows instead of violet ones.
- **Accent on the ground**: gradient words, icons and focus rings mix 45% white into each Aurora stop (75% for X's black theme) so they keep AA; accent buttons keep the full-strength gradient and gain a hairline `rgba(255, 255, 255, 0.22)` inner edge.

## Typography

Typography relies on **Plus Jakarta Sans** for all tiers to convey an open, welcoming, and contemporary humanistic warmth.

### Stylistic Directives
- **Subtle Editorial Weight Contrast**: Large headlines use lighter weights (`300` to `400`) to remain graceful and airy rather than heavy or aggressive.
- **Emphasis Through Color Gradients**: When emphasizing words in headline statements (e.g., "Discover Yourself"), apply text-fill gradients utilizing the Dawn-to-Indigo ramp instead of heavy font weights.
- **Secondary Content**: Metadata, timestamps, and categories should use muted slate-violet (`#78748E`) in `label-md` or `label-sm` with slightly relaxed letter spacing.

## Layout & Spacing

The layout model uses a fluid, content-first grid with generous whitespace to cultivate mental clarity and an unhurried, contemplative rhythm.

### Grid & Viewports
- **Mobile (<768px)**: 4-column layout with `margin: 1.25rem` and `gutter: 1rem`. Glass cards generally span the full 4 columns.
- **Tablet (768px - 1024px)**: 8-column layout with `margin: 2rem` and `gutter: 1.25rem`.
- **Desktop (>1024px)**: 12-column layout max-width constrained to `1200px` centered, with `margin: 3rem` and `gutter: 1.5rem`.

### Spacing Philosophy
- Vertical stack spacing between logical dream sections favors expansive gaps (`space-lg` to `space-xl`).
- Component internal padding retains comfortable breathing space (minimum `space-md` on compact pills, `space-lg` on glass cards).

## Elevation & Depth

Visual hierarchy is maintained through translucency, backdrop diffusion, and ambient iridescent glows rather than traditional opaque shadows.

### Glassmorphic Layers
- **Background Atmosphere (Level 0)**: Canvas rendered with organic radial color gradients layered under subtle noise or ethereal 3D orbs.
- **Passive Floating Panes (Level 1)**: `background: rgba(255, 255, 255, 0.45)`, `backdrop-filter: blur(24px)`, border: `1px solid rgba(255, 255, 255, 0.5)`. Box shadow: `0 8px 32px 0 rgba(108, 92, 231, 0.08)`.
- **Raised Action Sheets & Floating Nav (Level 2)**: `background: rgba(255, 255, 255, 0.72)`, `backdrop-filter: blur(36px)`, border: `1px solid rgba(255, 255, 255, 0.8)`. Box shadow: `0 12px 40px 0 rgba(74, 58, 128, 0.12)`.
- **Active Radiant Elements (Glow Level)**: Key interactive spheres or active states emit an ambient halo using `box-shadow: 0 0 24px rgba(162, 155, 254, 0.5)`.

## Shapes

The shape vocabulary is strictly organic, gentle, and pill-shaped (level 3). Sharp corners are entirely avoided to evoke emotional softness and safety.

- **Buttons & Chips**: Fully pill-shaped (`border-radius: 9999px`).
- **Cards & Sheet Surfaces**: Extra-generous curves (`rounded-xl` or `2rem` to `2.5rem`), echoing smooth river stones or soft cloud silhouettes.
- **Avatars & Mood Orbs**: Perfect circles (`border-radius: 50%`) with translucent gloss borders.

## Components

### Buttons
- **Primary Gradient Button**: Full pill geometry. Background: `linear-gradient(135deg, #FF9F93 0%, #A29BFE 60%, #6C5CE7 100%)`. Text color: `#FFFFFF` (`label-lg`). Shadow: `0 8px 24px rgba(108, 92, 231, 0.3)`. Hover/Press: subtle brightness scale (`filter: brightness(1.05)`).
- **Secondary Glass Button**: Full pill geometry. Background: `rgba(255, 255, 255, 0.55)`, backdrop-blur: `16px`. Border: `1px solid rgba(255, 255, 255, 0.8)`. Text color: `#403D58`.
- **Dark Pill Action Button**: Background `#403D58`, text `#FFFFFF`. Used for compact controls (e.g., "Edit" or active period toggles).

### Chips & Symbol Tags
- Pill containers with `rgba(255, 255, 255, 0.4)` fill and `1px solid rgba(255, 255, 255, 0.6)`.
- Typography: `label-md` in slate indigo `#5B5675`.
- Margin between tags: `space-xs` (0.25rem).

### Mood Tracking Spheres & Waveforms
- **Mood Indicators**: Dynamic 3D or pseudo-3D spheres with soft specular highlights, reflecting mood hues (Positive Purple, Neutral Dawn, Negative Rose). Each sphere emits a diffuse chromatic drop glow.
- **Audio / Frequency Waveforms**: Vertical bars with full pill endpoints (`border-radius: 9999px`) rendered with a white-to-lavender translucent gradient (`rgba(255, 255, 255, 0.7)` to `rgba(255, 255, 255, 0.2)`).

### Input Fields & Text Areas
- Enclosed in frosted glass panels (`background: rgba(255, 255, 255, 0.35)`).
- Border: `1px solid rgba(255, 255, 255, 0.5)`.
- Focus State: Border color illuminates to `rgba(162, 155, 254, 0.9)` accompanied by an ambient lavender ring glow (`0 0 0 3px rgba(162, 155, 254, 0.25)`).

### Bottom Navigation Bar
- A floating frosted glass pill decoupled from screen edges (`margin: 1.25rem` from bottom and sides).
- Height: `64px`, padding: `0 1.5rem`.
- Active Icon: Nestled within a dark pill or marked with a glowing iridescent lavender dot beneath.