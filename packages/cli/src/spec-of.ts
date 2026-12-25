import {
  type SpecIR,
  type SpecPlugin,
  type ValidateOptions,
  validateAuth,
  validateSpec,
} from "@smithable/core";

/** The files that say what a spec means: smithable.yml, and the sign-in file of the same version. */
export interface SpecTexts {
  spec: string;
  auth?: string | null | undefined;
  plugins?: SpecPlugin[] | undefined;
}

/** What smithable.yml is read with: the project's plugins, and the roles the sign-in file defines. */
export function specOptions({ auth, plugins }: Omit<SpecTexts, "spec">): ValidateOptions {
  const roles = auth
    ? validateAuth({ path: "smithable.auth.yml", text: auth }).auth?.roles.map((r) => r.name)
    : undefined;
  return { ...(roles ? { roles } : {}), ...(plugins ? { plugins } : {}) };
}

/**
 * The app these files describe; undefined when smithable.yml has errors. Read with its roles, since
 * a name may be a role's and a field's. An old version whose two files do not fit is read without.
 */
export function specOf(files: SpecTexts): SpecIR | undefined {
  const file = { path: "smithable.yml", text: files.spec };
  const options = specOptions(files);
  const { ir } = validateSpec(file, options);
  if (ir || !options.roles) return ir;
  return validateSpec(file, specOptions({ plugins: files.plugins })).ir;
}
