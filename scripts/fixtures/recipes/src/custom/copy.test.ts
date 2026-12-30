// An action's copy of a record that holds every kind of uploaded file, with the records of a list
// that hold some: it is made, and starts without them. The original keeps its own.
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { recipes, steps, user } from "#/db/schema";
import { runBakeAgain } from "#/generated/actions/bake-again.server";
import type { Viewer } from "#/kit/access";

const baker = {
  id: "baker",
  name: "Baker",
  email: "baker@example.test",
  role: "admin",
} as Viewer;

test("a record with a document, a list of them, a sound and pictures is copied without them", async () => {
  db.insert(user)
    .values({ ...baker, emailVerified: true } as never)
    .run();
  // As uploads are stored: under the model's name, by what is in them.
  const at = (model: string, kind: string) => `${model}/${"a".repeat(24)}.${kind}`;
  const photo = (model: string) => ({ file: at(model, "webp"), alt: "", width: 1, height: 1 });
  const paper = (model: string) => ({
    file: at(model, "pdf"),
    name: "a.pdf",
    type: "application/pdf",
    size: 3,
  });
  const uploads = {
    photos: [photo("recipe")],
    card: paper("recipe"),
    scans: [paper("recipe")],
    told: { file: at("recipe", "mp3"), name: "a.mp3", type: "audio/mpeg", size: 3 },
  };
  const stepUploads = { photo: photo("step"), papers: [paper("step")] };
  const { id } = db
    .insert(recipes)
    .values({
      title: "Rye",
      cook: "Ada",
      status: "published",
      ownerId: baker.id,
      ...uploads,
    } as never)
    .returning({ id: recipes.id })
    .get();
  db.insert(steps)
    .values({ recipeId: id, ownerId: baker.id, text: "Knead", ...stepUploads } as never)
    .run();

  const made = await runBakeAgain(baker, id);

  const of = (one: number) => db.select().from(recipes).where(eq(recipes.id, one)).get();
  const stepOf = (one: number) => db.select().from(steps).where(eq(steps.recipeId, one)).all();
  expect(of(made)).toMatchObject({ title: "Rye", cook: "Ada", status: "draft" });
  expect(stepOf(made)).toMatchObject([{ text: "Knead" }]);
  const none = (value: unknown) => value === null || (Array.isArray(value) && !value.length);
  const copy = of(made) as Record<string, unknown>;
  expect(Object.keys(uploads).filter((key) => !none(copy[key]))).toEqual([]);
  expect(Object.keys(stepUploads).filter((key) => !none((stepOf(made)[0] as never)[key]))).toEqual(
    [],
  );
  expect(of(id)).toMatchObject(uploads);
  expect(stepOf(id)).toMatchObject([stepUploads]);
});
