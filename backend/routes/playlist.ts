import { Router } from 'express';
import { ioCoordinator } from '../database/ioCoordinator.js';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { mapVideo } from '../database/mappers.js';

const router = Router();
router.use(...authedMiddleware);

const MAX_PLAYLIST_ITEMS = 500;

function sanitizeM3u8Url(rawUrl: string | undefined, fallbackVideoId: string): string {
  const fallback = `https://drive.google.com/uc?id=${encodeURIComponent(fallbackVideoId)}&export=download`;
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;
  if (/[\r\n\u0000-\u001f\u007f]/.test(rawUrl)) return fallback;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return fallback;
    return parsed.toString();
  } catch {
    return fallback;
  }
}

router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const rows = ioCoordinator.dbRead('playlist:get', (_conn, stmt) =>
    stmt(
      `SELECT v.* FROM ndi_playlist p
       JOIN videos v ON v.user_id = p.user_id AND v.id = p.video_id
       WHERE p.user_id = ?
       ORDER BY p.position ASC`,
    ).all(sub) as any[],
  );
  res.json({ videos: rows.map(mapVideo) });
});

router.put('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const raw = req.body?.videoIds ?? [];
  if (!Array.isArray(raw)) {
    return res.status(400).json({ error: 'Campo "videoIds" deve ser um array de strings.' });
  }
  if (raw.length > MAX_PLAYLIST_ITEMS) {
    return res.status(400).json({ error: `Limite máximo de ${MAX_PLAYLIST_ITEMS} itens excedido.` });
  }

  const ids: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim() || item.length > 128) {
      return res.status(400).json({ error: 'Todos os elementos de "videoIds" devem ser strings válidas.' });
    }
    ids.push(item.trim());
  }

  ioCoordinator.writeImmediateSync('playlist:put', (_writer, stmt) => {
    stmt('DELETE FROM ndi_playlist WHERE user_id = ?').run(sub);
    const ownsStmt = stmt('SELECT 1 FROM videos WHERE user_id = ? AND id = ? LIMIT 1');
    const ins = stmt('INSERT INTO ndi_playlist (user_id, position, video_id) VALUES (?, ?, ?)');
    let position = 0;
    for (const id of ids) {
      if (ownsStmt.get(sub, id)) {
        ins.run(sub, position++, id);
      }
    }
  });
  res.json({ ok: true });
});

// POST /api/playlist/export — returns an .m3u8 playlist file for VLC / OBS
router.post('/export', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const rows = ioCoordinator.dbRead('playlist:export', (_conn, stmt) =>
    stmt(
      `SELECT v.* FROM ndi_playlist p
       JOIN videos v ON v.user_id = p.user_id AND v.id = p.video_id
       WHERE p.user_id = ?
       ORDER BY p.position ASC`,
    ).all(sub) as any[],
  );

  const videos = rows.map(mapVideo);

  let m3u8 = '#EXTM3U\n#EXT-X-VERSION:3\n';
  for (const v of videos) {
    const dur = Math.round(v.durationSeconds || 0);
    const title = v.name.replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').trim() || v.id;
    const link = sanitizeM3u8Url(v.webContentLink, v.id);
    m3u8 += `#EXTINF:${dur},${title}\n${link}\n`;
  }

  res.setHeader('Content-Type', 'application/x-mpegURL');
  res.setHeader('Content-Disposition', 'attachment; filename="galeria-fundos-playlist.m3u8"');
  res.send(m3u8);
});

export default router;
