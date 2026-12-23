# Share: a button for the page on screen, and a preview of its own

Status: proposed 2026-12-23. Nothing is built.

A reader who likes one article, one picture of a series or one song wants to send exactly that to a friend, and the friend should see its title and picture before opening it. Today an article's link shows both. Every other page's link shows the app's name at best, and no page has a button.

The feature belongs to the engine. Any app with public pages can use it, it needs no service of ours, and it is off until chosen.

## 1. What main does today

Read at `origin/main`, 2026-12-23.

| Part | Today |
| --- | --- |
| An article (`pages/articles.ts`) | The head has the title, the description, `og:title` and `og:image`. It has no `og:url`, no picture size, and takes its address from the request's headers itself, where the sitemap uses `originOf` (`kit/origin.ts`). |
| Every other page (`pageHead`) | A title and a description that are the same for every address of the page. |
| A page of one's own (`customRoute`) | The same fixed head. The route has no loader, so what the component reads can never reach the head. |
| `robots.txt` | A page at `/` is allowed as `/$`: the bare address only. `/?item=x` is closed to every robot that follows the file. |
| Pictures on records | WebP only, at most 1600 pixels a side and 1 MB, with copies 480 and 960 wide. `/files/…` gives a picture to whoever may read its record. |

## 2. The rule everything follows

**A preview is worked out as a visitor who is not signed in, whoever looks at the page.** The button shows only when there is a preview.

- The platform's robot fetches the page without a session, so it gets what any stranger gets. Working out the same for a signed-in viewer means that the head and the button never promise more than the friend will see.
- The access rules in `smithable.auth.yml` decide. No second list says what may be shared. A draft, a record only its owner reads and a page that needs sign-in give no preview and no button.
- A choice inside the app, such as leaving out what is marked for adults, is a condition too. In the model's public read (`where`) it holds by itself. In code of one's own the preview function (§4) must hold it, and gets no viewer it could take a wider right from.
- A record made for one family is shared by making it public first, with the app's own field and rule. The share button never opens anything.

## 3. The button

`ShareButton` in the kit takes the address, the title and the targets.

- **Which address.** The one the preview names, never what stands in the browser. A page that shows the latest item at `/` shares that item's own address. Search terms, filters and campaign marks are left behind.
- **On a phone or tablet** (`navigator.share` exists and the main pointer is coarse) it opens the device's own share menu. Closing that menu is not an error.
- **Elsewhere** it opens a small menu with plain links and **Copy link**. Some desktop browsers have a share menu as well, but not all, so a computer always gets the same list.
- **When copying is refused** or the page is not on https, the address is shown in a field, selected.
- **Nothing is loaded from any platform.** There is no script, picture or frame of theirs, so nobody is told who read the page, there is nothing to consent to and the Content Security Policy stays as it is. A link opens in a new tab with `noopener noreferrer`.
- It is a menu button for keyboard and screen reader, and its words are in the kit's language files. A platform's name is not translated.

The targets are a table in the kit, one row each: name, label, and the address as a template.

| Name | Address | By default | Documented by the platform |
| --- | --- | --- | --- |
| `facebook` | `https://www.facebook.com/sharer/sharer.php?u={url}` | yes | Not found. The documented dialog needs an app id, so this one is to be tried by hand (§7). |
| `whatsapp` | `https://wa.me/?text={title}%20{url}` | yes | Yes, in its help pages |
| `reddit` | `https://www.reddit.com/submit?url={url}&title={title}` | yes | Not found, to be tried by hand |
| `email` | `mailto:?subject={title}&body={url}` | yes | A standard |
| `x` | `https://twitter.com/intent/tweet?url={url}&text={title}` | no | To be checked at the build |

Copy link is always there. A new platform is a new row and a word in the spec reference.

## 4. The preview

### What the head gets

`title`, `description`, `og:title`, `og:description`, `og:url`, `og:type`, `og:site_name`, and with a picture `og:image` with its width, height and alt text and `twitter:card`. The last is read by more than one platform.

- `og:url` and the picture's address begin with `originOf(request)`, for articles too.
- The text is the summary, on one line, cut at 200 characters.
- The picture is the copy 960 wide, else the picture itself. WhatsApp asks for less than 600 KB and at least 300 pixels of width, Facebook for less than 8 MB and at least 200 by 200.
- Without a picture of its own a page has no `og:image`.

**WebP is not settled.** Facebook's guide names JPEG, GIF and PNG as types. Reports from others say that WebP works, and reports about WhatsApp disagree. The first step (§7) tries it on real platforms. If one that is on by default refuses it, the browser sends one more copy when a picture is uploaded, a JPEG 1200 wide, as it sends the two smaller ones today. Nothing on the server then needs to convert pictures.

### An article

Everything is known from the page's parts, which the spec names or infers from the fields' types. The generated route reads the article once more as a visitor. If that finds nothing, there is no button and no `og:` tag.

### A page of one's own

Smithable cannot know what such a page shows, so its code says it, in one function that is created once as a stub:

```ts
// src/custom/share/reader.ts
import type { ShareAsk, SharePreview } from "#/generated/share/reader";

export async function share({ caller, search }: ShareAsk): Promise<SharePreview | null> {
  const item = await pictures.first(caller, { where: { address: search.get("item") ?? "" } });
  return item && { path: `/?item=${encodeURIComponent(item.address)}`, title: item.title, text: item.caption, picture: { of: item, field: "picture" } };
}
```

- `caller` is always the signed-out visitor. The signed-in person is not passed in at all.
- `search` is the address's own query as `URLSearchParams`. The router's parsed values would turn an address like `1e2` into the number 100.
- `path` must be a path on this app and on this page's route, and the picture a picture field of a record the function read. Anything else gives no preview, and a line in the app's log.
- `null`, or an error, gives the page its ordinary head and no button. The page itself still opens.
- The route calls it in its loader, on the server for the first page and again when the address changes. The component gets the result as `share` among its props and places `<ShareButton share={share} />` where it wants.
- The component should read its item from the same address, so the button and the picture on screen cannot part.

`ShareButton` joins the drawing group of the approved surface, and `share/<page>` its hook points ([custom-code-surface.md §2](custom-code-surface.md)).

### Robots

`robots.txt` allows `/?` as well when the page at `/` has `share`. Other pages are allowed by the beginning of their address already. The sitemap stays as it is.

## 5. How it is switched on

```yaml
pages:
  blog:
    articles: Post
    share: true                          # the default targets and Copy link
  reader:
    custom: Reader
    share: [facebook, whatsapp]          # these, in this order, and Copy link
```

- It is in `smithable.yml` because it is something the app does. How the button looks follows the theme.
- It is allowed on article pages and pages of one's own. On another kind, on a page that is not public, or with an unknown target, `smithable validate` says so and names what fits.
- Operations: `setShare page [targets…]` and `removeShare page`. Removing it leaves the project's own file in place, as for a page.
- An app without the key is generated byte for byte as before, except that an article's head uses `originOf` and gains `og:url` and the picture's size.

**The five questions** ([ARCHITECTURE §2.4](../ARCHITECTURE.md#24-growing-the-dsl)):

| Question | Answer |
| --- | --- |
| Common across applications? | Blogs, picture series, story and music collections, events and shops all want one item sent on. |
| Deterministic? | For an article the parts are known. For a page of one's own, one typed function gives them. No model is asked. |
| Less AI or ambiguity? | Without it each request becomes a hand-made button, often with a platform's script, and a head that such a page cannot change at all today. |
| Technology-neutral? | It names a wish and platforms, no tags or addresses. |
| Better than text and custom code? | The rule in §2 is easy to get wrong by hand: a preview made for the viewer shows a draft to its writer and looks right. |

## 6. What it does not do

- **No counts** of shares or likes from a platform. They need the platform's script or a key.
- **No page for each target**, such as a picture made for one platform's format. A tall or very wide picture is cropped as the platform likes.
- **Other pages** (landing pages, lists, records) keep today's head. They can come later with the same key.
- **What was shared stays with the platform.** It keeps its own copy of the title and picture. When a record is unpublished, the link stops working at once, but an old preview may remain. The documentation says so.
- **On localhost** the button and the tags are there, but no platform can fetch them. The preview needs a public address, wherever the app runs. The documentation says this as well.

## 7. Steps

1. **Try the unknowns** on a public test page with made-up content: WebP and JPEG on Facebook, WhatsApp and Reddit, and each address in §3's table. The answers go into this note. *Done when* the table has no "to be tried" left.
2. **The preview for articles**, `originOf`, the key, its validation and operations, the spec reference.
3. **The button** with its targets and words, on articles.
4. **Pages of one's own**: the function, the loader, the prop, `robots.txt`, the approved surface.

The generated tests of an app with `share` show, for the article page:

- a public article has its own title, address and picture in the head of the first HTML, asked for without a session;
- a draft and a record the visitor may not read give the same answer as an address that does not exist;
- the draft's writer, signed in, sees the page without a button and without `og:` tags.

For a page of one's own the engine's tests show that the function never gets the signed-in caller, that a path to another site and a throwing function give no preview, and that two addresses that differ only as `1`, `1.0` and `1e0` stay apart.

The build uses the access rules and changes none. If it turns out to need a change there, it stops and is planned again as a sensitive change.

## 8. For the reader of this note

1. Is `share` in `smithable.yml` right, or is it presentation and belongs in `smithable.ux.yml`?
2. A signed-in viewer costs an article page one more read, as a visitor. Is that fine, or should the head be left out for signed-in viewers and only the button ask?
3. Should a page inside an organisation, behind sign-in, have a button with Copy link alone? This note says no for now.
