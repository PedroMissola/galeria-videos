import { ioCoordinator } from '../database/ioCoordinator.js';
import { formatBytes, mapVideo } from '../database/mappers.js';
import { BILINGUAL_SYNONYMS } from '../ml/layerC_search.js';
import { stripDiacritics } from '../ml/preprocess.js';
import { CANONICAL_FORMAT_LABELS, normalizeFormatFilter, type FormatKey } from './taxonomy.js';
import type { DriveVideo } from '../types/index.js';

export type GroupByOption = 'none' | 'theme' | 'folder' | 'resolution';

export interface CatalogQueryParams {
  q?: string;
  format?: string;
  aspectRatio?: string;
  folderId?: string;
  tag?: string;
  category?: string;
  family?: string;
  subfamily?: string;
  color?: string;
  language?: string;
  status?: 'valid' | 'corrupted' | 'all';
  favorites?: boolean;
  sort?: string;
  groupBy?: GroupByOption;
  page?: number;
  limit?: number;
  groupPreviewLimit?: number;
}

export interface CatalogGroup {
  id: string;
  name: string;
  filterType: 'tag' | 'folder' | 'format';
  filterValue: string;
  count: number;
  totalSizeBytes: number;
  totalSizeFormatted: string;
  videos: DriveVideo[];
  hasMoreVideos: boolean;
}

export function buildFtsQuery(raw: string): string | null {
  const cleaned = stripDiacritics(raw)
    .trim()
    .replace(/["'()*^:{}[\]\\/+-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return null;

  const terms = cleaned
    .split(' ')
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length > 0 && !['and', 'or', 'not', 'near'].includes(t));

  if (terms.length === 0) return null;

  return terms
    .map((t) => {
      const syns = BILINGUAL_SYNONYMS[t];
      if (!syns || syns.length === 0) return `"${t}"*`;
      const expanded = Array.from(
        new Set([
          t,
          ...syns
            .flatMap((s) => s.split(/[\s-]+/))
            .map((s) => stripDiacritics(s).toLowerCase().replace(/[^a-z0-9]/g, ''))
            .filter((s) => s.length >= 2),
        ]),
      );
      if (expanded.length === 1) return `"${expanded[0]}"*`;
      return `(${expanded.map((e) => `"${e}"*`).join(' OR ')})`;
    })
    .join(' AND ');
}

interface WhereClauseResult {
  fromSql: string;
  whereSql: string;
  params: any[];
  ftsQuery: string | null;
}

function buildWhereClause(
  userId: string,
  opts: {
    q?: string;
    format?: string;
    aspectRatio?: string;
    folderId?: string;
    tag?: string;
    category?: string;
    family?: string;
    subfamily?: string;
    color?: string;
    language?: string;
    status?: 'valid' | 'corrupted' | 'all';
    favorites?: boolean;
  },
): WhereClauseResult {
  const ftsQuery = opts.q ? buildFtsQuery(opts.q) : null;
  const fromSql = ftsQuery
    ? 'FROM videos v JOIN videos_fts fts ON fts.rowid = v.rowid'
    : 'FROM videos v';

  const conditions: string[] = ['v.user_id = ?'];
  const params: any[] = [userId];

  const statusFilter = opts.status ?? 'valid';
  if (statusFilter !== 'all') {
    conditions.push("COALESCE(v.media_status, 'valid') = ?");
    params.push(statusFilter);
  }

  if (ftsQuery) {
    conditions.push('videos_fts MATCH ?');
    params.push(ftsQuery);
  }

  const normalizedFormat = normalizeFormatFilter(opts.format);
  if (normalizedFormat !== 'all') {
    conditions.push('v.format_key = ?');
    params.push(normalizedFormat);
  }

  if (opts.aspectRatio && opts.aspectRatio !== 'all') {
    conditions.push('v.aspect_ratio_key = ?');
    params.push(opts.aspectRatio);
  }

  if (opts.folderId && opts.folderId !== 'all') {
    conditions.push('v.folder_id = ?');
    params.push(opts.folderId);
  }

  if (opts.tag && opts.tag.trim()) {
    const tagTrim = opts.tag.trim();
    const tagLike = `%${tagTrim}%`;
    conditions.push(
      '(LOWER(COALESCE(v.ml_family, \'\')) = LOWER(?) OR LOWER(COALESCE(v.categoria_agrupamento, \'\')) = LOWER(?) OR LOWER(COALESCE(v.nome_principal, \'\')) = LOWER(?) OR LOWER(COALESCE(v.tags_extraidas, \'\')) LIKE LOWER(?))',
    );
    params.push(tagTrim, tagTrim, tagTrim, tagLike);
  }

  if (opts.category && opts.category !== 'all') {
    conditions.push('v.functional_category = ?');
    params.push(opts.category);
  }

  if (opts.family && opts.family !== 'all') {
    conditions.push('v.ml_family = ?');
    params.push(opts.family);
  }

  if (opts.subfamily && opts.subfamily !== 'all') {
    conditions.push('v.ml_subfamily = ?');
    params.push(opts.subfamily);
  }

  if (opts.color && opts.color !== 'all') {
    conditions.push("LOWER(COALESCE(v.colors_json, '')) LIKE LOWER(?)");
    params.push(`%${opts.color.trim()}%`);
  }

  if (opts.language && opts.language !== 'all') {
    conditions.push('v.language = ?');
    params.push(opts.language);
  }

  if (opts.favorites) {
    conditions.push(
      'EXISTS (SELECT 1 FROM favorites fav WHERE fav.user_id = v.user_id AND fav.video_id = v.id)',
    );
  }

  return {
    fromSql,
    whereSql: conditions.join(' AND '),
    params,
    ftsQuery,
  };
}

function buildOrderBySql(sort: string | undefined, hasFts: boolean): string {
  switch (sort) {
    case 'relevance':
      return hasFts
        ? 'ORDER BY bm25(videos_fts, 10.0, 8.0, 6.0, 5.0, 3.0, 2.0, 2.0, 1.0) ASC, v.created_time DESC'
        : 'ORDER BY v.created_time DESC';
    case 'upload-oldest':
    case 'oldest':
      return 'ORDER BY v.created_time ASC';
    case 'name-asc':
      return 'ORDER BY LOWER(v.name) ASC';
    case 'name-desc':
      return 'ORDER BY LOWER(v.name) DESC';
    case 'resolution-desc':
      return 'ORDER BY (v.width * v.height + CASE WHEN v.is_ultrawide = 1 THEN 50000 ELSE 0 END) DESC, LOWER(v.name) ASC';
    case 'resolution-asc':
      return 'ORDER BY (v.width * v.height + CASE WHEN v.is_ultrawide = 1 THEN 50000 ELSE 0 END) ASC, LOWER(v.name) ASC';
    case 'size-desc':
      return 'ORDER BY v.size_bytes DESC, LOWER(v.name) ASC';
    case 'duration-desc':
      return 'ORDER BY v.duration_seconds DESC, LOWER(v.name) ASC';
    case 'upload-newest':
    case 'newest':
    default:
      return hasFts
        ? 'ORDER BY bm25(videos_fts, 10.0, 8.0, 6.0, 5.0, 3.0, 2.0, 2.0, 1.0) ASC, v.created_time DESC'
        : 'ORDER BY v.created_time DESC';
  }
}

export function queryCatalog(userId: string, input: CatalogQueryParams) {
  return ioCoordinator.dbRead('catalog:query', (_conn, stmt) => {
    const page = Math.max(1, Number(input.page || 1));
    const limit = Math.min(100, Math.max(4, Number(input.limit || 20)));
    const groupPreviewLimit = Math.min(50, Math.max(4, Number(input.groupPreviewLimit || 12)));
    const groupBy: GroupByOption =
      input.groupBy && ['none', 'theme', 'folder', 'resolution'].includes(input.groupBy)
        ? input.groupBy
        : 'none';

    const baseFilter = buildWhereClause(userId, input);
    const orderBySql = buildOrderBySql(input.sort, Boolean(baseFilter.ftsQuery));

    const hasNoFilters =
      !baseFilter.ftsQuery &&
      normalizeFormatFilter(input.format) === 'all' &&
      (!input.aspectRatio || input.aspectRatio === 'all') &&
      (!input.folderId || input.folderId === 'all') &&
      !input.tag?.trim() &&
      (!input.category || input.category === 'all') &&
      (!input.family || input.family === 'all') &&
      (!input.subfamily || input.subfamily === 'all') &&
      (!input.color || input.color === 'all') &&
      (!input.language || input.language === 'all') &&
      (!input.status || input.status === 'valid') &&
      !input.favorites;

    // 1. O(1) Summary from materialized user_catalog_stats + root folder
    const statsRow = stmt(
      `SELECT
         COALESCE(total_videos, 0) AS total,
         COALESCE(total_bytes, 0) AS bytes,
         COALESCE(favorites_count, 0) AS favorites_count,
         last_cached_at AS last_sync
       FROM user_catalog_stats
       WHERE user_id = ?
       LIMIT 1`,
    ).get(userId) as
      | { total: number; bytes: number; favorites_count: number; last_sync: number | null }
      | undefined;

    const catalogTotals = statsRow ?? { total: 0, bytes: 0, favorites_count: 0, last_sync: null };
    const favoritesCount = catalogTotals.favorites_count;

    const rootFolderRow = stmt(
      'SELECT id, name, parent_id, path FROM root_folders WHERE user_id = ? LIMIT 1',
    ).get(userId) as { id: string; name: string; parent_id?: string | null; path: string } | undefined;

    const corruptedCount = (
      stmt(
        "SELECT COUNT(*) AS c FROM videos WHERE user_id = ? AND media_status = 'corrupted'",
      ).get(userId) as { c: number }
    ).c;

    const filteredTotals =
      hasNoFilters && corruptedCount === 0
        ? { total: catalogTotals.total, bytes: catalogTotals.bytes }
        : (stmt(
            `SELECT COUNT(*) AS total, COALESCE(SUM(v.size_bytes), 0) AS bytes
             ${baseFilter.fromSql}
             WHERE ${baseFilter.whereSql}`,
          ).get(...baseFilter.params) as { total: number; bytes: number });

    const hasMlFilters =
      (input.category && input.category !== 'all') ||
      (input.family && input.family !== 'all') ||
      (input.subfamily && input.subfamily !== 'all') ||
      (input.color && input.color !== 'all') ||
      (input.language && input.language !== 'all') ||
      (input.status && input.status !== 'valid');

    // 2. Dynamic contextualized facets
    const formatRows =
      !baseFilter.ftsQuery &&
      (!input.aspectRatio || input.aspectRatio === 'all') &&
      (!input.folderId || input.folderId === 'all') &&
      !input.tag?.trim() &&
      !input.favorites &&
      !hasMlFilters
        ? (stmt(
            `SELECT format_key, video_count AS count
             FROM v_user_format_distribution
             WHERE user_id = ?`,
          ).all(userId) as Array<{ format_key: string; count: number }>)
        : (() => {
            const formatFacetWhere = buildWhereClause(userId, { ...input, format: 'all' });
            return stmt(
              `SELECT COALESCE(v.format_key, '1080P') AS format_key, COUNT(*) AS count
               ${formatFacetWhere.fromSql}
               WHERE ${formatFacetWhere.whereSql}
               GROUP BY COALESCE(v.format_key, '1080P')`,
            ).all(...formatFacetWhere.params) as Array<{ format_key: string; count: number }>;
          })();

    const formatCounts: Record<string, number> = {
      all: 0,
      '1080P': 0,
      '4K': 0,
      '1440P': 0,
      '720P': 0,
      '9:16': 0,
      '1:1': 0,
      '4:3': 0,
      ULTRAWIDE: 0,
      SUPER_ULTRAWIDE: 0,
      TRIPLE_ULTRAWIDE: 0,
    };
    for (const row of formatRows) {
      formatCounts[row.format_key] = row.count;
      formatCounts.all += row.count;
    }

    // Folder facet (ignores active folderId filter)
    const allSubfolders = stmt(
      'SELECT id, name, parent_id, path, video_count FROM subfolders WHERE user_id = ? ORDER BY path ASC',
    ).all(userId) as Array<{
      id: string;
      name: string;
      parent_id?: string | null;
      path: string;
      video_count: number;
    }>;

    const folderFacetIsGlobal =
      !baseFilter.ftsQuery &&
      normalizeFormatFilter(input.format) === 'all' &&
      (!input.aspectRatio || input.aspectRatio === 'all') &&
      !input.tag?.trim() &&
      !input.favorites &&
      !hasMlFilters;

    let folderCountMap: Map<string, number> | null = null;
    if (!folderFacetIsGlobal) {
      const folderFacetWhere = buildWhereClause(userId, { ...input, folderId: 'all' });
      const folderCountRows = stmt(
        `SELECT v.folder_id AS id, COUNT(*) AS count
         ${folderFacetWhere.fromSql}
         WHERE ${folderFacetWhere.whereSql}
         GROUP BY v.folder_id`,
      ).all(...folderFacetWhere.params) as Array<{ id: string; count: number }>;
      folderCountMap = new Map(folderCountRows.map((r) => [r.id, r.count]));
    }

    const foldersFacet = allSubfolders.map((f) => ({
      id: f.id,
      name: f.name,
      parentId: f.parent_id ?? undefined,
      path: f.path,
      videoCount: folderCountMap ? (folderCountMap.get(f.id) ?? 0) : f.video_count,
    }));

    // Top tags facet (ignores active tag filter)
    const topTagRows =
      !baseFilter.ftsQuery &&
      normalizeFormatFilter(input.format) === 'all' &&
      (!input.aspectRatio || input.aspectRatio === 'all') &&
      (!input.folderId || input.folderId === 'all') &&
      !input.favorites &&
      !hasMlFilters
        ? (stmt(
            `SELECT theme AS tag, video_count AS count
             FROM v_user_top_themes
             WHERE user_id = ?
             ORDER BY count DESC, LOWER(theme) ASC
             LIMIT 16`,
          ).all(userId) as Array<{ tag: string; count: number }>)
        : (() => {
            const tagFacetWhere = buildWhereClause(userId, { ...input, tag: undefined });
            return stmt(
              `SELECT v.nome_principal AS tag, COUNT(*) AS count
               ${tagFacetWhere.fromSql}
               WHERE ${tagFacetWhere.whereSql}
                 AND v.nome_principal IS NOT NULL AND v.nome_principal != ''
               GROUP BY v.nome_principal
               ORDER BY count DESC, LOWER(v.nome_principal) ASC
               LIMIT 16`,
            ).all(...tagFacetWhere.params) as Array<{ tag: string; count: number }>;
          })();

    // Functional category, language & color facets (contextualized)
    const catFacetWhere = buildWhereClause(userId, { ...input, category: 'all' });
    const categoryRows = stmt(
      `SELECT v.functional_category AS category, COUNT(*) AS count
       ${catFacetWhere.fromSql}
       WHERE ${catFacetWhere.whereSql} AND v.functional_category IS NOT NULL
       GROUP BY v.functional_category
       ORDER BY count DESC`,
    ).all(...catFacetWhere.params) as Array<{ category: string; count: number }>;

    const langFacetWhere = buildWhereClause(userId, { ...input, language: 'all' });
    const languageRows = stmt(
      `SELECT v.language AS language, COUNT(*) AS count
       ${langFacetWhere.fromSql}
       WHERE ${langFacetWhere.whereSql} AND v.language IS NOT NULL
       GROUP BY v.language
       ORDER BY count DESC`,
    ).all(...langFacetWhere.params) as Array<{ language: string; count: number }>;

    const colorFacetWhere = buildWhereClause(userId, { ...input, color: 'all' });
    const colorJsonRows = stmt(
      `SELECT v.colors_json
       ${colorFacetWhere.fromSql}
       WHERE ${colorFacetWhere.whereSql} AND v.colors_json IS NOT NULL AND v.colors_json != '[]'`,
    ).all(...colorFacetWhere.params) as Array<{ colors_json: string }>;

    const colorCountsMap = new Map<string, number>();
    for (const cr of colorJsonRows) {
      try {
        const arr = JSON.parse(cr.colors_json);
        if (Array.isArray(arr)) {
          for (const c of arr) {
            if (typeof c === 'string' && c) {
              colorCountsMap.set(c, (colorCountsMap.get(c) || 0) + 1);
            }
          }
        }
      } catch {}
    }
    const topColors = Array.from(colorCountsMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([color, count]) => ({ color, count }));

    const summary = {
      totalCatalogVideos: catalogTotals.total,
      totalCatalogBytes: catalogTotals.bytes,
      totalCatalogSizeFormatted: formatBytes(catalogTotals.bytes),
      filteredCount: filteredTotals.total,
      filteredBytes: filteredTotals.bytes,
      filteredSizeFormatted: formatBytes(filteredTotals.bytes),
      favoritesCount,
      corruptedCount,
      lastSyncTime: catalogTotals.last_sync ? catalogTotals.last_sync * 1000 : null,
      rootFolder: rootFolderRow
        ? {
            id: rootFolderRow.id,
            name: rootFolderRow.name,
            parentId: rootFolderRow.parent_id ?? undefined,
            path: rootFolderRow.path,
          }
        : null,
    };

    const facets = {
      formats: formatCounts,
      folders: foldersFacet,
      topTags: topTagRows,
      categories: categoryRows,
      colors: topColors,
      languages: languageRows,
    };

    // 3A. Standard Grid Mode (server-side pagination)
    if (groupBy === 'none') {
      const totalItems = filteredTotals.total;
      const totalPages = Math.max(1, Math.ceil(totalItems / limit));
      const safePage = Math.min(page, totalPages);
      const offset = (safePage - 1) * limit;

      const rows = stmt(
        `SELECT v.*,
                CASE WHEN fav.video_id IS NOT NULL THEN 1 ELSE 0 END AS is_favorite
         ${baseFilter.fromSql}
         LEFT JOIN favorites fav ON fav.user_id = v.user_id AND fav.video_id = v.id
         WHERE ${baseFilter.whereSql}
         ${orderBySql}
         LIMIT ? OFFSET ?`,
      ).all(...baseFilter.params, limit, offset) as any[];

      return {
        mode: 'grid' as const,
        items: rows.map(mapVideo),
        groups: [] as CatalogGroup[],
        pagination: {
          page: safePage,
          limit,
          totalItems,
          totalGroups: 0,
          totalPages,
          hasNext: safePage < totalPages,
          hasPrev: safePage > 1,
        },
        summary,
        facets,
      };
    }

    // 3B. Grouped Mode (paginated groups on server, with preview slice per group)
    let groupKeyExpr =
      "COALESCE(NULLIF(v.ml_family, ''), COALESCE(NULLIF(v.categoria_agrupamento, ''), COALESCE(v.nome_principal, 'Outros')))";
    let filterType: 'tag' | 'folder' | 'format' = 'tag';

    if (groupBy === 'folder') {
      groupKeyExpr = "COALESCE(NULLIF(v.folder_id, ''), 'root')";
      filterType = 'folder';
    } else if (groupBy === 'resolution') {
      groupKeyExpr = "COALESCE(NULLIF(v.format_key, ''), '1080P')";
      filterType = 'format';
    }

    const allGroupsMeta = stmt(
      `SELECT
         ${groupKeyExpr} AS group_key,
         MAX(COALESCE(v.folder_path, 'FUNDOS')) AS folder_path_sample,
         COUNT(*) AS count,
         COALESCE(SUM(v.size_bytes), 0) AS total_bytes
       ${baseFilter.fromSql}
       WHERE ${baseFilter.whereSql}
       GROUP BY ${groupKeyExpr}
       ORDER BY count DESC, LOWER(group_key) ASC`,
    ).all(...baseFilter.params) as Array<{
      group_key: string;
      folder_path_sample: string;
      count: number;
      total_bytes: number;
    }>;

    const totalGroups = allGroupsMeta.length;
    const groupPageLimit = Math.min(25, Math.max(4, limit));
    const totalPages = Math.max(1, Math.ceil(totalGroups / groupPageLimit));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * groupPageLimit;
    const pageGroupsMeta = allGroupsMeta.slice(offset, offset + groupPageLimit);

    const groups: CatalogGroup[] = pageGroupsMeta.map((gm) => {
      const groupCondition = `${groupKeyExpr} = ?`;
      const rows = stmt(
        `SELECT v.*,
                CASE WHEN fav.video_id IS NOT NULL THEN 1 ELSE 0 END AS is_favorite
         ${baseFilter.fromSql}
         LEFT JOIN favorites fav ON fav.user_id = v.user_id AND fav.video_id = v.id
         WHERE ${baseFilter.whereSql} AND ${groupCondition}
         ${orderBySql}
         LIMIT ?`,
      ).all(...baseFilter.params, gm.group_key, groupPreviewLimit) as any[];

      let displayName = gm.group_key;
      if (groupBy === 'folder') {
        displayName = gm.folder_path_sample || gm.group_key;
      } else if (groupBy === 'resolution') {
        displayName =
          CANONICAL_FORMAT_LABELS[gm.group_key as FormatKey] || gm.group_key;
      }

      return {
        id: `${groupBy}-${gm.group_key}`,
        name: displayName,
        filterType,
        filterValue: gm.group_key,
        count: gm.count,
        totalSizeBytes: gm.total_bytes,
        totalSizeFormatted: formatBytes(gm.total_bytes),
        videos: rows.map(mapVideo),
        hasMoreVideos: gm.count > rows.length,
      };
    });

    return {
      mode: 'grouped' as const,
      items: [] as DriveVideo[],
      groups,
      pagination: {
        page: safePage,
        limit: groupPageLimit,
        totalItems: filteredTotals.total,
        totalGroups,
        totalPages,
        hasNext: safePage < totalPages,
        hasPrev: safePage > 1,
      },
      summary,
      facets,
    };
  });
}

export interface AutocompleteItem {
  id: string;
  type: 'video' | 'tag' | 'folder' | 'format';
  title: string;
  subtitle?: string;
  value: string;
  formatKey?: string;
  folderId?: string;
}

const AUTOCOMPLETE_FORMATS: Array<{ id: FormatKey; name: string }> = [
  { id: '1080P', name: '1080P Full HD (16:9)' },
  { id: '4K', name: '4K UHD (3840×2160)' },
  { id: '9:16', name: 'Vertical (9:16)' },
  { id: '1:1', name: 'Quadrado (1:1)' },
  { id: '4:3', name: 'Standard (4:3)' },
  { id: 'ULTRAWIDE', name: 'Ultrawide (21:9)' },
  { id: 'SUPER_ULTRAWIDE', name: 'Super Ultrawide (32:9)' },
  { id: 'TRIPLE_ULTRAWIDE', name: 'Triple Ultrawide (48:9)' },
];

export function autocompleteCatalog(userId: string, rawQuery: string): AutocompleteItem[] {
  return ioCoordinator.dbRead('catalog:autocomplete', (_conn, stmt) => {
    const q = rawQuery.trim();
    const qLower = q.toLowerCase();
    const items: AutocompleteItem[] = [];

    if (!q) {
      const topTags = stmt(
        `SELECT theme AS tag, video_count AS count
         FROM v_user_top_themes
         WHERE user_id = ?
         ORDER BY count DESC
         LIMIT 5`,
      ).all(userId) as Array<{ tag: string; count: number }>;

      for (const t of topTags) {
        items.push({
          id: `tag-quick-${t.tag}`,
          type: 'tag',
          title: t.tag,
          subtitle: `${t.count} vídeos com este tema`,
          value: t.tag,
        });
      }

      for (const fmt of AUTOCOMPLETE_FORMATS.slice(0, 5)) {
        items.push({
          id: `fmt-quick-${fmt.id}`,
          type: 'format',
          title: fmt.name,
          subtitle: 'Filtro de formato e proporção',
          value: fmt.name,
          formatKey: fmt.id,
        });
      }

      return items.slice(0, 8);
    }

    // 1. Matching tags
    const tagMatches = stmt(
      `SELECT theme AS tag, video_count AS count
       FROM v_user_top_themes
       WHERE user_id = ? AND LOWER(theme) LIKE LOWER(?)
       ORDER BY count DESC
       LIMIT 3`,
    ).all(userId, `%${q}%`) as Array<{ tag: string; count: number }>;

    for (const t of tagMatches) {
      items.push({
        id: `tag-${t.tag}`,
        type: 'tag',
        title: t.tag,
        subtitle: `${t.count} vídeos com este tema`,
        value: t.tag,
      });
    }

    // 2. Matching formats (case-insensitive)
    for (const fmt of AUTOCOMPLETE_FORMATS) {
      if (fmt.name.toLowerCase().includes(qLower) || fmt.id.toLowerCase().includes(qLower)) {
        items.push({
          id: `fmt-${fmt.id}`,
          type: 'format',
          title: fmt.name,
          subtitle: 'Filtro de formato e proporção',
          value: fmt.name,
          formatKey: fmt.id,
        });
      }
    }

    // 3. Matching folders
    const folderMatches = stmt(
      `SELECT id, name, path, video_count
       FROM subfolders
       WHERE user_id = ? AND (LOWER(name) LIKE LOWER(?) OR LOWER(path) LIKE LOWER(?))
       ORDER BY video_count DESC
       LIMIT 3`,
    ).all(userId, `%${q}%`, `%${q}%`) as Array<{ id: string; name: string; path: string; video_count: number }>;

    for (const f of folderMatches) {
      items.push({
        id: `folder-${f.id}`,
        type: 'folder',
        title: f.name,
        subtitle: `${f.path} (${f.video_count})`,
        value: f.name,
        folderId: f.id,
      });
    }

    // 4. FTS5 video matches
    const fts = buildFtsQuery(q);
    if (fts) {
      const vidMatches = stmt(
        `SELECT v.id, v.name, v.resolution_label, v.folder_path
         FROM videos v
         JOIN videos_fts fts ON fts.rowid = v.rowid
         WHERE v.user_id = ? AND videos_fts MATCH ?
         ORDER BY bm25(videos_fts, 10.0, 8.0, 6.0, 5.0, 3.0, 2.0, 2.0, 1.0) ASC
         LIMIT 4`,
      ).all(userId, fts) as Array<{ id: string; name: string; resolution_label: string; folder_path: string }>;

      for (const v of vidMatches) {
        items.push({
          id: `vid-${v.id}`,
          type: 'video',
          title: v.name,
          subtitle: `${v.resolution_label} • ${v.folder_path}`,
          value: v.name,
        });
      }
    }

    return items.slice(0, 8);
  });
}

export function getSimilarVideos(userId: string, targetId: string): DriveVideo[] | null {
  return ioCoordinator.dbRead('catalog:similar', (_conn, stmt) => {
    const target = stmt('SELECT * FROM videos WHERE user_id = ? AND id = ? LIMIT 1').get(
      userId,
      targetId,
    ) as any;

    if (!target) return null;

    const folderId = target.folder_id || '';
    const formatKey = target.format_key || '';
    const categoria = target.categoria_agrupamento || '';
    const nomePrincipal = target.nome_principal || '';

    // Indexed CTE candidate pre-filtering (avoids full user table scan)
    const rows = stmt(
      `WITH candidates AS (
         SELECT id FROM (SELECT id FROM videos WHERE user_id = ? AND categoria_agrupamento = ? AND ? != '' AND id != ? LIMIT 30)
         UNION
         SELECT id FROM (SELECT id FROM videos WHERE user_id = ? AND nome_principal = ? AND ? != '' AND id != ? LIMIT 30)
         UNION
         SELECT id FROM (SELECT id FROM videos WHERE user_id = ? AND folder_id = ? AND ? != '' AND id != ? LIMIT 30)
         UNION
         SELECT id FROM (SELECT id FROM videos WHERE user_id = ? AND format_key = ? AND ? != '' AND id != ? LIMIT 20)
       )
       SELECT v.*,
         CASE WHEN f.video_id IS NOT NULL THEN 1 ELSE 0 END AS is_favorite,
         (CASE WHEN v.categoria_agrupamento = ? AND ? != '' THEN 4 ELSE 0 END) +
         (CASE WHEN v.nome_principal = ? AND ? != '' THEN 3 ELSE 0 END) +
         (CASE WHEN v.folder_id = ? AND ? != '' THEN 2 ELSE 0 END) +
         (CASE WHEN v.format_key = ? AND ? != '' THEN 1 ELSE 0 END) AS score
       FROM candidates c
       JOIN videos v ON v.user_id = ? AND v.id = c.id
       LEFT JOIN favorites f ON f.user_id = v.user_id AND f.video_id = v.id
       WHERE COALESCE(v.media_status, 'valid') = 'valid'
       ORDER BY score DESC, COALESCE(v.created_time, v.modified_time) DESC
       LIMIT 10`,
    ).all(
      userId, categoria, categoria, targetId,
      userId, nomePrincipal, nomePrincipal, targetId,
      userId, folderId, folderId, targetId,
      userId, formatKey, formatKey, targetId,
      categoria, categoria,
      nomePrincipal, nomePrincipal,
      folderId, folderId,
      formatKey, formatKey,
      userId,
    ) as any[];

    return rows.map(mapVideo);
  });
}
