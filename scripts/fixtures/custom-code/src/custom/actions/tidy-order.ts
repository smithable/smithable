// Its viewer typed as it was before callers were handed out: the functions take it as it is given.
import type {
  TidyOrderInput,
  TidyOrderOutput,
  TidyOrderTouches,
} from "#/generated/actions/tidy-order";
import type { Viewer } from "#/kit/access";

/** What a test has the code try besides its work. */
export const tried: { run?: (touched: TidyOrderTouches, viewer: Viewer | null) => unknown } = {};

export async function tidyOrder(
  input: TidyOrderInput,
  viewer: Viewer | null,
  touched: TidyOrderTouches,
): Promise<TidyOrderOutput> {
  if (tried.run) await tried.run(touched, viewer);
  else await touched.order.update(viewer, input.order, { status: "closed" });
}
