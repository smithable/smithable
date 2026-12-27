import { afterEach, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  createRouter: () => ({ state: { location: { pathname: "/" } }, subscribe: vi.fn() }),
  parseSearchWith: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createIsomorphicFn: () => ({ server: () => vi.fn() }),
}));
vi.mock("../templates/src/kit/AppShell", () => ({ Loading: null }));
vi.mock("../templates/src/kit/params", () => ({ asTyped: vi.fn() }));
vi.mock("./routeTree.gen", () => ({ routeTree: {} }));

const path: string = "../templates/src/router.tsx";
const { getRouter } = await import(path);

afterEach(() => vi.unstubAllGlobals());

it("focuses a replacement page, keeps menu focus and ignores filter changes", () => {
  const heading = { focus: vi.fn(), textContent: "Customers" };
  const status = { isConnected: false, setAttribute: vi.fn(), textContent: "" };
  const body = {
    append: vi.fn(() => {
      status.isConnected = true;
    }),
  };
  let framedElsewhere = false;
  const doc = {
    hasFocus: () => !framedElsewhere,
    body,
    activeElement: body as object,
    addEventListener: vi.fn(),
    createElement: () => status,
    querySelector: () => heading,
  };
  vi.stubGlobal("document", doc);
  const router = getRouter();
  const rendered = router.subscribe.mock.calls.find(
    ([event]: string[]) => event === "onRendered",
  )[1];
  const show = (pathname: string, search = "") => rendered({ toLocation: { pathname, search } });
  show("/");
  expect(heading.focus).not.toHaveBeenCalled();
  show("/customers");
  expect(heading.focus).toHaveBeenCalledTimes(1);
  show("/customers", "?q=a");
  expect(heading.focus).toHaveBeenCalledTimes(1);
  doc.activeElement = {};
  heading.textContent = "Orders";
  show("/orders");
  expect(heading.focus).toHaveBeenCalledTimes(1);
  expect(status.textContent).toBe("Orders");
  // A framed app the person is not in (Studio's preview): say where it went, take no keyboard.
  doc.activeElement = body;
  framedElsewhere = true;
  heading.textContent = "Invoices";
  show("/invoices");
  expect(heading.focus).toHaveBeenCalledTimes(1);
  expect(status.textContent).toBe("Invoices");
  expect(body.append).toHaveBeenCalledTimes(1);
});
