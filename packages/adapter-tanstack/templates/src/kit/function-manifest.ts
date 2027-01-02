// The production build takes each function's address from the generated list. The development
// server looks up its modules directly and has its own names.
interface Entry {
  kind: string;
  path: string;
  file?: string;
  handler?: string;
}

export function functionManifest(entries: readonly Entry[]) {
  const ids = new Map<string, string>();
  const key = (file: string, handler: string) => `${file.replaceAll("\\", "/")}#${handler}`;
  for (const { kind, path, file, handler } of entries) {
    if (kind !== "function" || !file || !handler) continue;
    const name = key(file, `${handler}_createServerFn_handler`);
    if (ids.has(name)) throw new Error(`Repeated server function: ${name}`);
    ids.set(name, path.slice("/_serverFn/".length));
  }
  return {
    generateFunctionId: ({ filename, functionName }: { filename: string; functionName: string }) =>
      ids.get(key(filename, functionName)),
  };
}
