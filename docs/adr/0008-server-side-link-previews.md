# ADR 0008: Link previews are fetched by the server and kept as snapshots

- **Status:** accepted
- **Date:** 2026-12-24

## Context

A link on its own is the dullest thing in a feed. Everyone else shows a card, but there are three ways to get one, and
two of them cost something we've promised not to spend:

- **The reader's browser loads it.** Every linked site learns who is reading which post.
- **The author's client supplies it.** Then a card can say anything, about any site.
- **The server fetches it.** Private and honest, but now strangers can point our server at any address they like,
  including ones only our server can reach (SSRF).

## Decision

The server fetches, and a card is a snapshot.

1. All fetching goes through `safeFetch`, which refuses anything that isn't a plain web address on the public internet.
   It connects to the address it checked, and checks every redirect again.
2. The author sees the card before posting and can remove it, but can't edit it.
3. Pictures are re-encoded and stored by us, under the same visibility rule as photos.
4. `link_previews` rows are immutable. A page fetched again gets a new row. Posts point at the row they were published
   with.
5. The card shows the host it opens, taken from the final address.

## Consequences

- Readers stay private, and a page can't swap its card for something else after a post has spread.
- Cards can go stale. That's the trade for a snapshot, and the link itself is always live.
- Sites that block bots, or build their tags with JavaScript, get no card. The link still works.
- We send the `NoElonsBot` user agent, and links typed into the composer are fetched before the post is published.
- `htmlparser2` is a new dependency. Real pages are too messy for regular expressions.
- Hosts that only reach the internet through an HTTP proxy will need a proxy-aware version of `safeFetch`.
