export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function merge(base: any, user: unknown, path: string, problems: string[]): any {
  if (user === undefined) return structuredClone(base);
  if (Array.isArray(base)) {
    if (Array.isArray(user)) return structuredClone(user);
    problems.push(`${path} must be a list in [ ]. The default is used.`);
    return structuredClone(base);
  }
  if (isObject(base)) {
    if (!isObject(user)) {
      problems.push(`${path} must be a group in { }. The default is used.`);
      return structuredClone(base);
    }
    for (const key of Object.keys(user)) {
      if (!Object.hasOwn(base, key)) problems.push(`${path}.${key} is not a setting and is ignored. Check the spelling.`);
    }
    return Object.fromEntries(Object.keys(base).map((key) => [key, merge(base[key], user[key], `${path}.${key}`, problems)]));
  }
  if (typeof user !== typeof base) {
    problems.push(`${path} must be a ${typeof base === 'string' ? 'text in quotes' : typeof base}. The default is used.`);
    return base;
  }
  return user;
}
