# Privacy

Last updated 30 December 2026.

Draftably is made by Byron Wall. This page says what Draftably collects, why, and who else handles
it. Questions and requests go to [hello@draftably.dev](mailto:hello@draftably.dev).

## On your machine: nothing is sent

The editor, the Playground, the CLI and the npm packages run on your machine. Your diagrams stay in
your browser or your files. A Playground link keeps the source after the `#` in the address, which
the browser never sends to a server.

Two commands are the exception, because they make a URL for the render service: `draftably url`,
and the MCP tools `image_url` and `share_diagram`. The section below covers what happens when that URL is opened.

Icons are an exception on this website. A diagram on draftably.dev that names an icon from a set
other than Lucide, such as `icon=logos:aws-s3`, makes your browser ask
[Iconify](https://iconify.design) for that icon. Iconify receives the icon's name and your IP
address, and nothing else from the diagram. The CLI, `draftably open` and the npm packages never
ask.

[Diagram reports](#diagram-reports) are another exception, and only when you send one. The editor
asks draftably.dev whether reports are on when you open its Help menu or command palette. That
request carries no diagram.

## This website

draftably.dev uses Google Analytics to count visits: the pages you open, your browser and device,
and a rough location from your IP address. Google sets cookies for this. Cloudflare serves the site.

## Diagram reports

You can send a diagram that draws badly. Your words are replaced on your own machine first, unless
you choose to send your original text. [Report a diagram](/docs/report-a-diagram) says what is
replaced and what stays.

The service stores the diagram source you sent, your marks and note, the draftably version, whether
hiding the words changed the layout, when you sent it, and a hash of your IP address (never the
address itself). A report has no public link. The maintainer reads it to fix the drawing. Reports
are kept until they are deleted. To have one deleted, write to
[hello@draftably.dev](mailto:hello@draftably.dev).

The report page does not load Google Analytics.

## The render service

`draftably.dev/api` draws diagrams from image URLs, the REST API and the MCP server.

**Diagram source.** An image URL holds the diagram's source, so anyone with the URL can see the
diagram. The REST API and the MCP server receive the source in the request. The service draws it
and keeps the image in Cloudflare's cache, so the next request for the same diagram is fast and
free. A PNG carries its source inside the file. We never use diagrams to train models.

**MCP diagnostics.** We count calls by tool and record response status and error codes to find failures.
We no longer save new MCP requests or replies in our diagnostic database.
Earlier versions saved tool inputs, including diagram source, and reply text with the account,
client and time of the call. Those records have no automatic expiry. We plan to remove them.
To request removal, email [hello@draftably.dev](mailto:hello@draftably.dev).
Deliberately shared diagrams and the credit records described below are separate.

**Short links.** Creating a short link (`/api/link`, `/api/v1/share` or the MCP tool `share_diagram`)
stores the diagram's source in the service's database, so the link can draw it later. Anyone with
the link can see the diagram and its source. The service also stores when the link was made, the
account when an API key made it, and a hash of the IP address (never the address itself). To have
a link deleted, write to [hello@draftably.dev](mailto:hello@draftably.dev).

**Rate limits.** Requests without a key are counted by IP address for one minute. The count is not
kept after that.

**Your account.** When you sign in, the service stores:

- your email address, and when you made the account;
- your credit balance, and a record of each change to it (each paid render and each purchase);
- for each API key: its label, when you made it, when it was last used and whether it is revoked,
  and a SHA-256 hash of its secret. The key itself is never stored;
- a sign-in cookie that lasts 30 days, stored as a hash. It is the only cookie the service sets;
- each emailed sign-in link, as a hash, for 15 minutes.

**Email.** Sign-in links are sent through Cloudflare. The service emails you only to sign in, and
if the [terms](/terms) or this page change in a way that matters.

**Payments.** Stripe takes your card details when you buy credits. Draftably receives the purchase,
not your card number.

## Who else handles your data

- **Cloudflare** hosts the site and the service, its cache and its database, and sends sign-in
  email. Cloudflare can keep request logs, which include IP addresses and URLs, for a short time.
- **Stripe** takes payments for credit packs.
- **Google** runs the analytics on draftably.dev.
- **Iconify** sends icons to the Playground and the Editor on draftably.dev, as described above.

Draftably does not sell your data or share it with anyone else.

## Your choices

- Revoke an API key at any time on the [account page](https://draftably.dev/account).
- To delete your account, email [hello@draftably.dev](mailto:hello@draftably.dev) from the
  account's address. The account, its keys, its sign-in sessions and its credit record are deleted.
  Images already in the cache expire on their own.
- To see what your account holds, ask at the same address.

## Changes

When this page changes, the date at the top changes. If a change affects how your data is used,
account holders get an email first.
