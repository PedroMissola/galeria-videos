import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { DB_PATH, PROJECT_ROOT } from '../backend/config/paths.js';

interface VideoRow {
  name: string;
  width: number;
  height: number;
}

type VideoType = 'tripleultrawide' | 'superultrawide' | 'ultrawide' | 'normal';

interface CompactVideoItem {
  name: string;
  resolution: string;
  aspect_ratio: number | null;
  type: VideoType;
}

function classifyType(name: string, width: number, height: number): VideoType {
  if (width > 0 && height > 0) {
    const ar = width / height;
    if (ar >= 4.0) return 'tripleultrawide';
    if (ar >= 3.0) return 'superultrawide';
    if (ar >= 2.1) return 'ultrawide';
    return 'normal';
  }

  const lower = name.toLowerCase();
  if (lower.includes('triple')) return 'tripleultrawide';
  if (lower.includes('super')) return 'superultrawide';
  if (lower.includes('ultrawide')) return 'ultrawide';
  return 'normal';
}

function main() {
  if (!fs.existsSync(DB_PATH)) {
    console.error(`Banco SQLite não encontrado em: ${DB_PATH}`);
    process.exit(1);
  }

  const db = new Database(DB_PATH, { readonly: true, fileMustExist: true });

  try {
    const rows = db
      .prepare('SELECT name, width, height FROM videos ORDER BY rowid ASC')
      .all() as VideoRow[];

    const counts: Record<VideoType, number> = {
      normal: 0,
      ultrawide: 0,
      superultrawide: 0,
      tripleultrawide: 0,
    };

    const items: CompactVideoItem[] = rows.map((row) => {
      const width = Number(row.width || 0);
      const height = Number(row.height || 0);
      const aspectRatio = width > 0 && height > 0 ? Number((width / height).toFixed(2)) : null;
      const type = classifyType(row.name, width, height);
      counts[type] += 1;

      return {
        name: row.name,
        resolution: `${width}x${height}`,
        aspect_ratio: aspectRatio,
        type,
      };
    });

    const outPath = path.join(PROJECT_ROOT, 'videos_inventory.json');
    fs.writeFileSync(outPath, JSON.stringify(items), 'utf8');
    const sizeKB = (fs.statSync(outPath).size / 1024).toFixed(1);

    console.log(
      JSON.stringify(
        {
          file: outPath,
          sizeKB: Number(sizeKB),
          total_items: items.length,
          counts,
        },
        null,
        2,
      ),
    );
  } finally {
    db.close();
  }
}

main();
