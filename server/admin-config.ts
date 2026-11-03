export type AdminIdParseResult = { ids: Set<string>; invalidCount: number; duplicateCount: number; excessCount: number };

/** Accept the documented CSV format plus whitespace/semicolon separated legacy values. */
export function parseSuperAdminTelegramIds(raw: string | undefined): AdminIdParseResult {
  if (!raw?.trim()) return { ids: new Set(), invalidCount: 0, duplicateCount: 0, excessCount: 0 };
  let source = raw.trim();
  if (source.startsWith('[') && source.endsWith(']')) source = source.slice(1, -1);
  const tokens = source.split(/[\s,;|]+/).map((item) => item.replace(/^['"]|['"]$/g, '')).filter(Boolean);
  const valid = tokens.filter((item) => /^\d{5,16}$/.test(item));
  const unique = [...new Set(valid)];
  return {
    ids: new Set(unique.slice(0, 4)),
    invalidCount: tokens.length - valid.length,
    duplicateCount: valid.length - unique.length,
    excessCount: Math.max(0, unique.length - 4),
  };
}
