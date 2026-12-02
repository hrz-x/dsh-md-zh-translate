# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-03

### Added

- A **中文** action in the right-panel Markdown preview header that opens the
  document machine-translated into Chinese in a new right-panel tab.
- Structure-preserving splitting: headings, lists, tables, quotes, links,
  images, fenced code and leading YAML frontmatter keep their shape; fenced
  code is never sent for translation.
- Masking of inline code and link/image destinations around the translator, so
  its punctuation rewriting cannot break Markdown syntax.
- Progressive rendering per finished chunk, a **Stop** control, retry from the
  start, and a 60-second deadline on every Host request.
- A tab body that stays mounted across tab switches, pane moves and a collapsed
  column, so a finished translation is neither discarded nor sent again.
- Localized English and Chinese UI strings, and detection of documents that are
  already Chinese.
- Same-origin-only Host routes (`/dsh-md-zh-translate/source` and
  `/dsh-md-zh-translate/translate`) with stable error codes.
