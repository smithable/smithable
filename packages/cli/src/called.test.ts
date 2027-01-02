import { expect, test } from "vitest";
import { called } from "./called.js";

const files = {
  "smithable.yml": `smithable: 0.1
app: { name: Desk }
models:
  Service:
    fields: { name: string! }
  Enquiry:
    fields: { name: string! }
pages:
  services: { crud: Service }
  enquiries: { crud: Enquiry }
`,
};

test("records are called by the app's words, and two called the same by their names too (T7339)", () => {
  expect(called(files, ["Service", "Enquiry"])).toBe("services and enquiries");
  const same = {
    ...files,
    "smithable.content.yml": `smithableContent: 0.1
language: en
models:
  Service: { pluralLabel: Requests }
  Enquiry: { pluralLabel: Requests }
`,
  };
  expect(called(same, ["Enquiry"])).toBe("requests (enquiry)");
  expect(called(same, ["Service", "Enquiry"])).toBe("requests (service) and requests (enquiry)");
});
