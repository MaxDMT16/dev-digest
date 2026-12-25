/** kebab-case slug (2-64 chars) or the fallback. Shared by skills and CI export. */
export function slugify(input: string, fallback = 'imported-skill'): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
  return /^[a-z0-9][a-z0-9-]{1,63}$/.test(slug) ? slug : fallback;
}
