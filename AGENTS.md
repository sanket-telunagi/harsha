# Harsha — Agent Guidelines

Current visual spec: [`docs/design-system.md`](docs/design-system.md) (theme tokens live in `web/ui/src/theme.css`).

> **Design systems & themes can evolve.** Treat the **visual aesthetic** (colors, radii, fonts, elevation, density) as token-driven defaults — change them centrally in `web/ui/src/theme.css` and `docs/design-system.md` rather than scattering overrides in feature code. Keep the **structural rules** below consistent so the whole app stays easy to re-theme.

## 1. Structural & Component Reuse (Keep Consistent)

Always reuse the repo's shared primitives so a future theme or primitive change only has to happen in one place.

| Need | Preferred Import | Avoid in Feature Code |
| --- | --- | --- |
| Buttons | `@/components/ui/button` (`Button`) | Raw `<button>` with duplicated ad-hoc styles |
| Dropdown / Select | `@/components/ui/select` (or `AdminSelect` in admin) | Raw `<select>`, `@ui-sdk/select` |
| Text / Number / Password Input | `@/components/ui/input` (`Input`) | Raw `<input type="text\|email\|number\|password">` |
| Textarea | `@/components/ui/input` (`Textarea`) | Raw `<textarea>` |
| Boolean Toggle | `@/components/ui/switch` (`Switch`) or `Checkbox` | Raw `<input type="checkbox">` |
| Tabs | `@/components/ui/tabs` (Base UI) | Mixing legacy `from "ui"` `Tabs` in new code |
| Dialog / Confirm / Prompt | `@/components/ui/dialog`, `ConfirmDialog`, `PromptDialog` | `window.confirm()`, `window.alert()`, `window.prompt()` |
| Toasts | `@/components/ui/sonner` (`toast`) | Direct `"sonner"` import, legacy `@/components/ui/toast` |
| Icons | `lucide-react` (single icon set) | `@tabler/*`, `@heroicons/*`, inline UI `<svg>` |
| Loading States | `@/components/ui/skeleton` (`Skeleton`, `TableSkeleton`, `CardGridSkeleton`) | Full-pane `animate-spin` or bare `"Loading..."` text |
| Status / Pills | `@/components/ui/badge` (`Badge`) or `StatusDot` | One-off styled pill spans |
| Copyable IDs / Codes | `@/components/ui/copy-tag` (`CopyTag`) | Hand-built `<code>` + copy button spans |
| Keyboard Hints | `@/components/ui/kbd` (`Kbd`) | Hand-styled `<span>` keycaps |
| Admin Blocks | `@/features/admin/components/admin-primitives` (`AdminCard`, `AdminCallout`, `AdminField`, `AdminStatCard`, `AdminSelect`) | Copy-pasted card/error/KPI/field markup |

## 2. Theme-Safe Styling & Alignment

- **Use semantic tokens, not hardcoded visuals:** reference `--color-*`, `--text-*`, `--radius-*`, `--density-*`, and font utilities (`font-sans`, `font-mono`) so re-theming works globally without editing feature files.
- **Avoid competing UI libraries:** do not add `@ui-sdk/*`, `@astryxdesign/*`, `@stylexjs/*`, `@tabler/icons-react`, or `@heroicons/react` without an explicit decision to replace the existing stack.
- **Spacing gotcha (`--spacing: 1px`):** `web/ui/src/theme.css` currently uses `1px` spacing units (`h-36` = `36px`, `w-288` = `288px`). **Never copy standard Tailwind `w-72` expecting `288px`!** Use explicit brackets (`max-w-[420px]`) when ambiguous.
- **Current typography & layout defaults** *(update in `docs/design-system.md` + `theme.css` if the theme changes)*:
  - `12px` readable floor (`11px` / `text-eyebrow` for uppercase micro headers & `<Kbd>`).
  - Semantic type classes (`text-heading`, `text-lg`, `text-label-strong`, `text-label`, `text-body`, `text-caption`, `text-eyebrow`); add `tabular-nums` on numbers, metrics, timestamps, and sizes.
  - Reserve `font-mono` for code, IDs, URLs, SQL, JSON, CRON, IPs, and paths.
  - 3-step radii (`rounded-md`, `rounded-lg`, `rounded-xl`; `rounded-full` for dots/avatars/chips).
  - Admin Console sidebar brand row and main `<header>` share the same height (`h-56`) so the bottom hairline aligns cleanly.
- **Motion & accessibility:** prefer explicit transitions (`transition-colors`, `transition-opacity`, `transition-transform`) over `transition-all`, keep visible `:focus-visible` outlines, and respect `prefers-reduced-motion`.

## 3. Changing the Design System or Theme

When intentionally redesigning or adding a new theme:
1. Update tokens in `web/ui/src/theme.css` (and `web/app/src/styles.css` if needed).
2. Update primitive variants in `web/app/src/components/ui/*` (and `admin-primitives.tsx`) rather than patching individual screens.
3. Update `docs/design-system.md` and adjust any theme-specific rules in `scripts/check_ui_standards.mjs`.

## Verification

```powershell
bun scripts/check_ui_standards.mjs
cd web/app; bun run typecheck
```
