/** MariaDB uses the column collation for case sensitivity; Prisma's `mode`
 * option is not supported by the MariaDB connector. */
function userSearchFilters(rawSearch) {
  const search = String(rawSearch || '').trim().slice(0, 120);
  if (!search) return [];
  return [
    { name: { contains: search } },
    { email: { contains: search } },
  ];
}

function userSearchWhere(rawSearch) {
  const filters = userSearchFilters(rawSearch);
  return filters.length ? { OR: filters } : null;
}

module.exports = { userSearchFilters, userSearchWhere };
