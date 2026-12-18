import { expect, test } from "vitest";

// The kit file is the app's own; it is loaded as the app would have it, not compiled here.
const path: string = "../templates/src/kit/assistant.server.ts";
const { answer, DICTATED } = (await import(path)) as {
  answer: (question: string, parts: Record<string, unknown>) => Promise<unknown>;
  DICTATED: string;
};

const offer = {
  summary: "Orders.",
  tools: [
    {
      name: "find",
      description: "Find orders.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
    },
  ],
};

/** What the model is sent for a question: its system message and its last message. */
async function sent(dictated?: boolean) {
  const bodies: { messages: { role: string; content: string }[] }[] = [];
  await answer("how do a user add a new add", {
    offer,
    kinds: [],
    call: async () => null,
    model: { url: "http://model.invalid", key: "k", model: "m", person: "p" },
    ...(dictated === undefined ? {} : { dictated }),
    fetch: async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: "Sorry." } }] }));
    },
  });
  const messages = bodies[0]?.messages ?? [];
  return { system: messages[0]?.content ?? "", last: messages.at(-1)?.content ?? "" };
}

test("a dictated question tells the model that words that sound alike may be wrong (T4186)", async () => {
  const dictated = await sent(true);
  expect(dictated.system).toContain(DICTATED);
  expect(DICTATED).toContain("add and ad");
  // The words the person said are passed on unchanged.
  expect(dictated.last).toBe("how do a user add a new add");
});

test("a typed question is sent as it always was (T4186)", async () => {
  for (const typed of [await sent(), await sent(false)]) {
    expect(typed.system).not.toContain("dictated");
    expect(typed.last).toBe("how do a user add a new add");
  }
});
