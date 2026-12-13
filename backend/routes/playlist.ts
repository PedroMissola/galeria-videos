import { Router } from 'express';
import { db } from '../database/db.js';
import { authedMiddleware, type AuthedRequest } from '../auth/auth.js';
import { mapVideo } from '../database/mappers.js';

const router = Router();
router.use(...authedMiddleware);

router.get('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const rows = db
    .prepare(
      `SELECT v.* FROM ndi_playlist p
       JOIN videos v ON v.user_id = p.user_id AND v.id = p.video_id
       WHERE p.user_id = ?
       ORDER BY p.position ASC`,
    )
    .all(sub) as any[];
  res.json({ videos: rows.map(mapVideo) });
});

router.put('/', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const ids: string[] = req.body?.videoIds ?? [];
  db.transaction(() => {
    db.prepare('DELETE FROM ndi_playlist WHERE user_id = ?').run(sub);
    const ins = db.prepare('INSERT INTO ndi_playlist (user_id, position, video_id) VALUES (?, ?, ?)');
    ids.forEach((id, i) => ins.run(sub, i, id));
  })();
  res.json({ ok: true });
});

// POST /api/playlist/export — returns an .m3u8 playlist file for VLC / OBS
router.post('/export', (req: AuthedRequest, res) => {
  const sub = req.user!.sub;
  const rows = db
    .prepare(
      `SELECT v.* FROM ndi_playlist p
       JOIN videos v ON v.user_id = p.user_id AND v.id = p.video_id
       WHERE p.user_id = ?
       ORDER BY p.position ASC`,
    )
    .all(sub) as any[];

  const videos = rows.map(mapVideo);

  let m3u8 = '#EXTM3U\n#EXT-X-VERSION:3\n';
  for (const v of videos) {
    const dur = Math.round(v.durationSeconds || 0);
    const title = v.name.replace(/[\r\n]/g, ' ');
    // Direct stream link or web content link
    const link = v.webContentLink || `https://drive.google.com/uc?id=${v.id}&export=download`;
    m3u8 += `#EXTINF:${dur},${title}\n${link}\n`;
  }

  res.setHeader('Content-Type', 'application/x-mpegURL');
  res.setHeader('Content-Disposition', 'attachment; filename="galeria-fundos-playlist.m3u8"');
  res.send(m3u8);
});

export default router;