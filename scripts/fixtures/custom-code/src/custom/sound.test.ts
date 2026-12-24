// A sound whose field became a file and then a sound again (docs/design/sound.md): the form sends
// every field at each save, also when something else was edited, and nothing said of it is lost.
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { customers } from "#/db/schema";
import { customerSchema } from "#/generated/customer.schema";
import { customerData } from "#/generated/customer.server";
import { caller } from "#/kit/testing";

const admin = caller("admin");
const sound = {
  file: `customer/${"a".repeat(24)}.mp3`,
  name: "voice.mp3",
  type: "audio/mpeg",
  size: 500,
  generated: true as const,
};

test("the mark of an AI-made sound outlives the saves made while its field is a file", async () => {
  // As changeField leaves it: the same stored value, now under a file field.
  const { id } = db.insert(customers).values({ name: "Ada", memo: sound }).returning().get();
  const stored = () => db.select().from(customers).where(eq(customers.id, id)).get();
  const row = stored();
  await customerData.update(admin, id, customerSchema.parse({ ...row, name: "Ada L" }));
  expect(stored()).toMatchObject({ name: "Ada L", memo: sound });
  // And as a sound again.
  expect(customerSchema.parse({ name: "Ada L", greeting: stored()?.memo }).greeting).toEqual(sound);
});

test("a document says nothing of an AI by itself, and nothing else gets in", () => {
  const { generated: _, ...document } = sound;
  const memo = (value: object) => customerSchema.parse({ name: "Ada", memo: value }).memo;
  expect(memo(document)).toEqual(document);
  expect(memo({ ...document, played: 3 })).toEqual(document);
  expect(() => memo({ ...document, generated: "yes" })).toThrow();
});
