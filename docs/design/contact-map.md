# The map in the contact section

A contact section shows its address as text and, beside it, **Open in Google Maps**: an ordinary link to a map search for the address. Nothing of a map provider loads with the page, so the section needs no consent, no frame and no entry in the page's Content-Security-Policy. The link works without JavaScript, and the address stays selectable.

The section's texts (`title`, `text`, `address`, `phone`, `email`, `hours`) live in `smithable.content.yml`; no look, context key or operation is involved.

## What was dropped, and why

A drawn map (a provider's page in a consent-gated frame, then a local cut of OpenStreetMap at a confirmed point) was built and taken out again: it needed a confirmed point, a provider setting, a key, a frame exception in the security headers and a consent notice, for what the link already gives the visitor. Johan chose the address with the link (H297, H307).

A project that still has the look key `map` (true or false), the content keys `at`, `mapNotice`, `mapShow`, `mapSkip` or `mapHide`, or the context key `map` is no longer read; validation warns, naming the key to take out, and the app still builds.
