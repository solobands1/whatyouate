export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) {
    try { return await nextResolve(specifier + ".ts", context); } catch { /* fall through */ }
  }
  return nextResolve(specifier, context);
}
