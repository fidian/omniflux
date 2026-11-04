# AGENTS.md

## Purpose

This repository builds **OmniFlux**, a single-file wiki. Prioritize portability, small output size, and maintainable source that compiles/minifies cleanly.

## Core Product Goals

1. Keep OmniFlux as a self-contained wiki in one HTML file.
2. Preserve no-build/no-backend runtime usage for normal users.
3. Keep output git-friendly (readable diffs/newlines in saved HTML).
4. Maintain CSS-based navigation and CSS-based sidebar expansion so reading works without JavaScript.
5. Preserve bidirectional Markdown/HTML behavior and wiki features documented in the in-app articles.

## JavaScript Size and Token Policy (Important)

The focus is to have **minimal code** in `omniflux.js` (not minified source, but less code to minify).

1. Prefer constructs with fewer JavaScript tokens when behavior is equivalent.
2. Use modern baseline JS features when they reduce token count and keep clarity.
3. Example preference:
    - Prefer `if (event.target?.tagName === 'A')` over `if (event.target && event.target.tagName === 'A')`.
4. Reuse helpers and existing utilities instead of duplicating logic.
5. Avoid verbose defensive patterns when concise baseline-safe syntax exists.
6. Keep `// @ts-check` and JSDoc typing approach intact unless there is a strong reason to change it.

## Project Structure Notes

- `omniflux.html`: The app and documentation content live here. Most feature documentation is in wiki articles inside this file.
- `omniflux.js`: Core runtime logic (editing, markdown/html conversion, save/import/upload/search/state).
- `omniflux.css`: Core styling, flags, layout, print behavior, CSS navigation/sidebar behavior.
- `README.md`: External project overview and high-level feature list.

## Coding Patterns to Follow

1. Keep code dependency-free and framework-free.
2. Prefer small reusable helpers over repeated inline logic.
3. Match existing naming conventions (`of-` classes, hyphenated IDs, existing helper names).
4. Preserve conversion behavior symmetry: changes in Markdown→HTML often require corresponding HTML→Markdown updates.
5. Preserve content transclusion and index/backlink/broken-link flows when touching content/state updates.
6. Keep browser compatibility aligned with modern baseline web platform features used by the repo.

## Documentation Requirements

1. **Keep `README.md` current** with meaningful user-facing changes.
2. The majority of feature documentation is in `omniflux.html` articles; keep them current with behavior changes.
3. If behavior, feature scope, shortcuts, or save/import flows change, update relevant docs.

## Testing and Validation Requirements

1. Functional changes must include automated test coverage (new test or an update to existing tests) unless impossible; if impossible, document why.
2. Prioritize targeted checks related to modified behavior.
3. For parser/converter behavior changes, ensure round-trip expectations still hold (Markdown↔HTML where applicable).
4. Do not skip practical verification for save/edit/navigation/search/import/upload paths when touched.

## Formatting Requirements

1. Run Prettier on files changed in a task before finishing.
2. Keep formatting consistent with existing repository style and Prettier output.

## Agent Working Rules

1. Make surgical changes; do not refactor unrelated areas.
2. Preserve existing behavior unless change is requested. If an improvement is suggested, ask for confirmation before changing behavior.
3. If introducing a new approach, prefer the one with fewer JS tokens when tradeoffs are otherwise equal.
4. Keep comments concise and only where they add real value.
5. When uncertain about intent that changes behavior, ask before broad changes.

## Round-Trip Verification Tool

`scripts/verify-roundtrip.mjs` checks that every page in any OmniFlux wiki file survives HTML → Markdown → HTML using the wiki's own editor in headless Chromium, the same path a person editing a page takes. Use it after changing the converters, and before handing over any wiki whose pages were generated or hand-edited outside the editor.

```sh
node scripts/verify-roundtrip.mjs path/to/wiki.html            # all pages
node scripts/verify-roundtrip.mjs path/to/wiki.html index faq  # selected pages ("index" = the index page)
npm run verify -- path/to/wiki.html
```

For each article it records the HTML, opens the editor and reads the Markdown, applies it, records the HTML again, reopens the editor, and cancels. A page passes when both the HTML and the Markdown are unchanged. Failures print the first differing line. Nothing is written to disk. The exit code is non-zero on any failure or page JavaScript error. It needs Playwright's Chromium (`npx playwright install chromium`) and falls back to the `playwright` package if `@playwright/test` isn't installed.

Known pitfalls it catches:

- Non-breaking spaces become plain spaces. Word joiners (U+2060) survive.
- Arbitrary HTML that isn't a custom element (such as `<span>` or `<div>`) is dropped. Custom elements such as `<raw-html>` survive, including `<script>` and `<style>` inside them.
- Not caught (the result is stable, just wrong): transcluding a selector that targets a table's contents, like `data-of-transclude="#page table"`, into `<raw-html>` copies only the table's inner rows, and the browser strips them to plain text. Transclude a page whose entire content is the table (`#page`), and check the rendered output, not just the round-trip.
- Uploaded images (including SVG) round-trip through `![alt](#file.svg)` references, as long as the image page exists before the page that references it is applied.
