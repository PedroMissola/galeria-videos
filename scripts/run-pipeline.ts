import { closeDatabases, db, migrate } from '../backend/database/db.js';
import { classifyVideoMetadata, runClassificationForUser } from '../backend/services/videoClassifier.js';
import { classifyVideoSpecs } from '../backend/services/taxonomy.js';

try {
  migrate();

  const testCases = [
    'JESUS-Moss-4K-Easter-Páscoa-WORSHIPWIDE.mp4',
    '1080P-Glass-Vertical-Lines-Blue-WORSHIPWIDE.mp4',
    'ELE-VIVE-Moss-SUPER_ULTRAWIDE-Easter-Páscoa-WORSHIPWIDE.mp4',
    'TRIPLE_ULTRAWIDE-Brushstrokes-Bars-Orange-WORSHIPWIDE.mp4',
    '4K-Colorful-Smoke-Arches-Down-Purple-WORSHIPWIDE.mp4',
  ];

  for (const tc of testCases) {
    console.log(tc, '=>', {
      specs: classifyVideoSpecs(tc).formatKey,
      meta: classifyVideoMetadata(tc),
    });
  }

  const users = db.prepare('SELECT DISTINCT user_id FROM videos').all() as Array<{ user_id: string }>;
  for (const u of users) {
    const res = runClassificationForUser(u.user_id);
    console.log(`Processed ${res.processed} videos for user ${u.user_id}`);
  }
} finally {
  closeDatabases();
}
