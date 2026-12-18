import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.nodes = [];
    this.events = new Map();
  }
  get children() {
    return this.nodes.filter((node) => node instanceof Element);
  }
  get textContent() {
    return this.nodes.map((node) => (node instanceof Element ? node.textContent : node)).join("");
  }
  set textContent(value) {
    this.nodes = [value];
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node instanceof Element) node.parent = this;
      this.nodes.push(node);
    }
  }
  replaceChildren(...nodes) {
    this.nodes = [];
    this.append(...nodes);
  }
  replaceWith(node) {
    const parent = this.parent;
    parent.nodes[parent.nodes.indexOf(this)] = node;
    node.parent = parent;
    this.parent = undefined;
  }
  remove() {
    if (this.parent) this.parent.nodes.splice(this.parent.nodes.indexOf(this), 1);
    this.parent = undefined;
  }
  get isConnected() {
    return Boolean(this.parent);
  }
  querySelectorAll(tag) {
    return this.children.flatMap((child) =>
      child.tagName === tag ? [child, ...child.querySelectorAll(tag)] : child.querySelectorAll(tag),
    );
  }
  querySelector(tag) {
    return this.querySelectorAll(tag)[0];
  }
  contains(element) {
    return element === this || this.children.some((child) => child.contains(element));
  }
  addEventListener(name, callback) {
    this.events.set(name, callback);
  }
  setAttribute() {}
  removeAttribute() {}
  focus() {}
}

function runPanel(file, match, root, fetch) {
  const body = new Element("body");
  body.append(root);
  const document = {
    body,
    querySelector: (selector) => (selector === match ? root : undefined),
    createElement: (tag) => new Element(tag),
    addEventListener() {},
  };
  runInNewContext(readFileSync(new URL(file, import.meta.url), "utf8"), {
    AbortController,
    document,
    fetch,
    location: { search: "" },
    TextDecoder,
    URL,
    window: { fetch, TextDecoder, ReadableStream },
  });
  return body;
}

const first = {
  title: "First",
  url: "https://docs.smithable.ai/first.html",
  line: "<!-- asked as: go live -->",
};
const cited = { title: "Publishing", url: "https://docs.smithable.ai/publish.html" };
const chunk = (value) => ({
  value: new TextEncoder().encode(`${JSON.stringify(value)}\n`),
  done: false,
});

function askPanel(final) {
  let readingFinal;
  const earlyShown = new Promise((resolve) => {
    readingFinal = resolve;
  });
  let finish;
  const finalChunk = new Promise((resolve) => {
    finish = () => resolve(chunk(final));
  });
  let reads = 0;
  const body = runPanel("./docs-ask.js", "header button.ask", new Element("button"), async () => ({
    ok: true,
    body: {
      getReader: () => ({
        read: async () => {
          reads++;
          if (reads === 1) return chunk({ parts: [first, cited] });
          if (reads === 2) {
            readingFinal();
            return finalChunk;
          }
          return { done: true };
        },
      }),
    },
  }));
  const prompt = body
    .querySelectorAll("button")
    .find((button) => button.textContent === "What is Smithable?");
  const done = prompt.onclick();
  return { body, earlyShown, done, finish };
}

test("the docs panel displays no early links and then puts the cited title below the answer", async () => {
  const { body, earlyShown, finish, done } = askPanel({
    kind: "answer",
    answer: `Publish from Studio. ${cited.url}`,
    view: { text: "Publish from Studio.", links: [cited] },
  });
  await earlyShown;
  assert.match(body.textContent, /Writing an answer/);
  assert.deepEqual(body.querySelectorAll("a"), []);
  finish();
  await done;
  assert.match(body.textContent, /Publish from Studio\.Read more: Publishing/);
  assert.doesNotMatch(body.textContent, /https:\/\/|asked as/);
  assert.deepEqual(
    body.querySelectorAll("a").map((link) => link.href),
    [cited.url],
  );
});

test("a not-covered answer shows the plain word Contact, not Read more: Contact (T3953)", async () => {
  const contact = { title: "Contact", url: "https://smithable.ai/contact" };
  const { body, finish, done } = askPanel({
    kind: "answer",
    answer: "The docs don't say.",
    view: { text: "The docs don't say.", links: [contact] },
  });
  finish();
  await done;
  assert.match(body.textContent, /The docs don't say\.Contact/);
  assert.doesNotMatch(body.textContent, /Read more/);
  assert.deepEqual(
    body.querySelectorAll("a").map((link) => [link.textContent, link.href]),
    [["Contact", contact.url]],
  );
});

test("the docs panel handles an old response and caps safe fallback titles", async () => {
  const old = askPanel({
    kind: "answer",
    answer: "Publish from Studio. https://docs.smithable.ai/unmatched.html",
  });
  old.finish();
  await old.done;
  assert.deepEqual(
    old.body.querySelectorAll("a").map((link) => link.href),
    [first.url],
  );
  assert.doesNotMatch(old.body.textContent, /unmatched\.html|asked as/);

  const extra = ["A", "B", "C", "D"].map((title) => ({
    title,
    url: `https://docs.smithable.ai/${title}`,
  }));
  const fallback = askPanel({
    kind: "fallback",
    answer: "See the docs.",
    view: {
      text: "See the docs.",
      links: [{ title: "Wrong host", url: "https://docs.smithable.ai.example.org/" }, ...extra],
    },
  });
  fallback.finish();
  await fallback.done;
  assert.deepEqual(
    fallback.body.querySelectorAll("a").map((link) => link.textContent),
    ["A", "B", "C"],
  );
});

test("docs search can match the hidden hint without showing it in the snippet", async () => {
  const form = new Element("form");
  const input = new Element("input");
  const list = new Element("ol");
  input.value = "self-host";
  form.append(input, list);
  runPanel("./docs-search.js", "form.search", form, async () => ({
    ok: true,
    json: async () => ({
      pages: [["run.html", "Running an app"]],
      parts: [
        [
          0,
          "Manual setup",
          "steps",
          "<!-- asked as: own server,\nself-host -->\nInstall the command line tool.",
        ],
      ],
    }),
  }));
  input.events.get("focus")();
  await new Promise(setImmediate);
  assert.equal(list.querySelector("a")?.href, "/run.html#steps");
  assert.match(list.textContent, /Install the command line tool/);
  assert.doesNotMatch(list.textContent, /asked as|own server|self-host|<!--/);
});
