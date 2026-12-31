// The production build takes each function's address from the generated list. The development
// server looks up its modules directly and has its own names.
import { relative } from "node:path";

interface Entry {
  kind: string;
  path: string;
  file?: string;
  handler?: string;
}

export function functionManifest(entries: readonly Entry[]) {
  const ids = new Map<string, string>();
  const functions = new Map<string, string>();
  const key = (file: string, handler: string) => `${file.replaceAll("\\", "/")}#${handler}`;
  for (const { kind, path, file, handler } of entries) {
    if (kind !== "function" || !file || !handler) continue;
    const name = key(file, `${handler}_createServerFn_handler`);
    const id = path.slice("/_serverFn/".length);
    if (ids.has(name) || functions.has(id)) throw new Error(`Repeated server function: ${name}`);
    ids.set(name, id);
    functions.set(id, name);
  }

  // Read Start's virtual resolver before bundling changes its imports and local names.
  // Compare both directions, including the module and export each address actually calls.
  function compare(source: string, root: string): string[] {
    const manifest = /const manifest = \{\n([\s\S]*?)\n\}/.exec(source)?.[1];
    if (manifest === undefined) return ["Cannot read the server function manifest."];
    const missing = new Map(functions);
    const differences: string[] = [];
    const row =
      /'([^']+)': \{\s*functionName: '(\w+)',\s*importer: \(\) => import\(("(?:[^"\\]|\\.)*")\)\s*\}/g;
    const rest = manifest.replace(row, (entry, id: string, handler: string, module: string) => {
      let file: string;
      try {
        file = (JSON.parse(module) as string).split("?")[0];
      } catch {
        return entry;
      }
      const name = key(relative(root, file), handler);
      if (missing.get(id) === name) missing.delete(id);
      else differences.push(`Built ${name} at ${id}`);
      return "";
    });
    if (/[^,\s]/.test(rest)) return ["Cannot read a server function entry."];
    for (const [id, name] of missing) differences.push(`Listed ${name} at ${id}`);
    return differences;
  }

  return {
    generateFunctionId: ({ filename, functionName }: { filename: string; functionName: string }) =>
      ids.get(key(filename, functionName)),
    compare,
  };
}
