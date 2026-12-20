# Changelog

## 0.1.0 (unreleased)

- Both packages build before packing and include English and Chinese usage guides.
  The React declarations include the disposable types Lexical needs for ES2022 consumers.
- Isolated pending revisions from caller mutations and subscriber failures. Repeated insertions
  at the same position are applied once. Host saves check the context of each marked passage.
- Added grouped review marks with three severity levels, `createMarkRangesTool`, editable
  highlights and `MarkReviewBar`. The Markdown demo links highlights to chat cards and
  lets reviewers convert a suggestion to a pending revision before accepting it.
- `@editnod/core`: `RevisionStore` with exact, overlap-aware and fuzzy anchoring, insert normalisation,
  supersession of equivalent proposals, batch accept in one conditional write, base-version drift
  detection, and `createProposeTool` for any agent framework.
- `@editnod/react-mdxeditor`: block-level review cards in MDXEditor with optional inline
  comparisons for small replacements, `useReviewRevisions`,
  `ReviewBar` with previous/next navigation and a list of revisions that could not be placed.
- Examples: a Markdown editor with scripted requests, inline review, highlighting and a
  read-only Markdown view, plus a Node command-line agent.
- License: [MITNC-1.0](LICENSE), with third-party terms in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
