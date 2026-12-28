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

**A preview is one public record, read as a visitor who is not signed in, whoever looks at the page.** The button shows only when there is one.

- The platform's robot fetches the page without a session, so it gets what any stranger gets. Reading the same for a signed-in viewer means that the head and the button never promise more than the friend will see.
- **One generated function does the reading, for the head and for the button.** It takes the page and the record's address and nothing else. It never asks who is signed in, and no code of the project's own runs in it. Handing such code an empty caller would not be enough: a helper could ask for the person itself (`currentCaller()`).
- **Everything in a preview comes from that record as it is stored:** the title, text and picture from fields the spec names, and the link from the record's own address. Nothing is copied from the request, so a search term or a mark in the visitor's address can not end up in a link.
- The access rules in `smithable.auth.yml` decide. A draft, a record only its owner reads and a page that needs sign-in give no preview and no button.
- A choice that keeps some records from view, such as a mark for adults, is a condition on the record: in the model's public read, or in `share`'s own `where` (§5) when visitors may open the record but it should not be passed on. A choice that one viewer has turned on for themselves changes nothing here.
- **When in doubt, nothing.** No record, more than one, an error or a slow answer: the page has its ordinary head and no button, and opens as usual.
- A record made for one family is shared by making it public first, with the app's own field and rule. The share button never opens anything.

## 3. The button

`<ShareButton item={…} />` takes one thing: the address of the record that is **on screen now**. It asks the function in §2 for that record and gets the link and the title, or nothing.

- **Which address.** The record's own, never what stands in the browser. A page that shows the latest item at `/` shares that item, also when a newer one has come since the page was opened. Search terms, filters and campaign marks are left behind.
- **Button and picture cannot part.** The answer carries the item it is for. While the visitor moves to the next item the button is hidden until the answer for that very item is there, and an answer for another one is dropped. The answer is fetched when the item is shown, not at the click, since a browser opens its share menu only straight after one.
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

### Which record a page's head shows

The one its address names, and only that. The head is made before the page's own code runs, so it cannot know what that code will choose.

- **An article** is named by its address already (`/blog/<address>`).
- **A page of one's own** names its record in the query: `/?picture=blue-hour`. `/` alone names none, and has the page's ordinary head. The button on `/` still shares the item on screen, since its link names it, and the friend's link then has the right preview.

The page's component gets the address it was opened with as the prop `item`, read by the same code as the head's, so the page and its head start from the same record.

**The address is text.** The router reads `?picture=1e2` as the number 100, and writes text that looks like a number or `true` in quotes. So:

- links and redirects to an item are made by one kit function with the router's own writer (`defaultStringifySearch`);
- the reader takes the router's value when it is text, else the raw text of the query. `1`, `1.0` and `1e0` are three addresses, quoted or typed by hand, in the first HTML, after a redirect and after moving within the page.

### An article without `share`

Its head keeps its title, summary and picture for links, as today, with two changes for every app with public articles:

- the tags for links come from the function in §2. A signed-out visitor's page costs nothing more, since its own read is that read already. For a signed-in viewer it is one more read. The writer of a draft keeps its title in the tab, and gets no tags for links;
- `og:url` and the picture's size are added, and addresses come from `originOf`.

### Robots

`robots.txt` allows `/?` as well when the page at `/` has `share`. Other pages are allowed by the beginning of their address already. The sitemap stays as it is.

## 5. How it is switched on

```yaml
pages:
  blog:
    articles: Post
    share: true                          # its parts are the articles' own
  gallery:
    route: /
    custom: Gallery
    share:
      record: Picture
      address: address                   # its unique text field; without one, the id
      title: title
      text: caption                      # optional
      picture: image                     # optional
      where: { audience: everyone }      # optional: only these are passed on
      to: [facebook, whatsapp]           # optional: these, in this order, and Copy link
```

- It is in `smithable.yml` because it is something the app does. How the button looks follows the theme.
- An article page takes `share: true`, or `share: { where: …, to: … }`. It places the button itself. On a page of one's own the project's component places `<ShareButton>` where it wants.
- The query's name is the record's name with a small first letter (`?picture=`), or `as: <name>`. `smithable validate --explain` shows it, and the other parts left unsaid. No part is guessed from a field's name.
- `smithable validate` refuses `share` on another kind of page and on a page that is not public, an unknown target, a field of the wrong type, and an address field that is not unique in the whole app. It warns when the public may not read the model, or may read all of one that has a choice or yes/no field and no `where` anywhere.
- Operations: `setShare page …` and `removeShare page`.
- An app without the key is generated as before, but for the articles' heads (above).

**The five questions** ([ARCHITECTURE §2.4](../ARCHITECTURE.md#24-growing-the-dsl)):

| Question | Answer |
| --- | --- |
| Common across applications? | Blogs, picture series, story and music collections, events and shops all want one item sent on. |
| Deterministic? | For an article the parts are known. For a page of one's own the spec names the record and its fields. No model is asked. |
| Less AI or ambiguity? | Without it each request becomes a hand-made button, often with a platform's script, and a head that such a page cannot change at all today. |
| Technology-neutral? | It names a wish and platforms, no tags or addresses. |
| Better than text and custom code? | The rule in §2 is easy to get wrong by hand: a preview made with the viewer's rights shows a draft to its writer and looks right. |

## 6. What it does not do

- **No counts** of shares or likes from a platform. They need the platform's script or a key.
- **No page for each target**, such as a picture made for one platform's format. A tall or very wide picture is cropped as the platform likes.
- **Other pages** (landing pages, lists, records) keep today's head. They can come later with the same key.
- **What was shared stays with the platform.** It keeps its own copy of the title and picture. When a record is unpublished, the link stops working at once, but an old preview may remain. The documentation says so.
- **On localhost** the button and the tags are there, but no platform can fetch them. The preview needs a public address. Apart from that the feature is the same on a checkout and on a hosted app. The documentation says this as well.
- **A page whose item is not one record** (a chart, a search, a story put together from several) has no preview. It can come when an app needs it.

## 7. Steps

1. **Try the unknowns** on a public test page with made-up content: WebP and JPEG on Facebook, WhatsApp and Reddit, and each address in §3's table. The answers go into this note. *Done when* the table has no "to be tried" left.
2. **The function in §2 and the articles' heads**, `originOf`, the key, its validation and operations, the spec reference.
3. **The button** with its targets and words, on articles.
4. **Pages of one's own**: the parts in the spec, the head, the prop, the kit's link function, `robots.txt`, and `ShareButton` in the approved surface's drawing group ([custom-code-surface.md §2](custom-code-surface.md)).

The tests, for both kinds of page, each in the first HTML, after moving within the page, in the button and in the picture's own address:

| Case | Shown |
| --- | --- |
| A public record, asked for without a session | its own title, link and picture |
| A draft opened by its writer, signed in | no tags for links, no button; the picture's address is refused to a stranger |
| A record outside `share`'s `where`, also for a viewer who has chosen to see such records | the page, no tags, no button |
| An address nobody has, two records, a read that fails | the ordinary head, no button |
| `?picture=x&q=private+words` | a link with the item alone |
| `1`, `1.0`, `1e0`, `true` and `"1"` as addresses: typed, linked, redirected to | each its own record |
| The latest item at `/`, a newer one published, then share | the item that was on screen |
| Two quick moves whose answers come in the wrong order | a button for the item on screen, or none |
| The visitor opens the shared link | the same record, with the same title and picture |

The build uses the access rules and changes none. If it turns out to need a change there, it stops and is planned again as a sensitive change.

## 8. Settled by the first read

- `share` belongs in `smithable.yml`.
- One more read for a signed-in viewer is right, and the head and the button share the function that makes it.
- A page behind sign-in has no button for now, not even with Copy link alone.
- The preview is not made by the project's own code. The first version of this note let a page give it in a function of its own.
