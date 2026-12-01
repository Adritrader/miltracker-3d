// Check every camera / live TV stream once and print the result.
//   npm run cameras:check            (watch pages)
//   YOUTUBE_API_KEY=... npm run cameras:check
// Use it before editing the list in services/cameraService.js.
import 'dotenv/config';
import { CAMERAS, checkCameras, getCameras } from '../services/cameraService.js';

const sum = await checkCameras({ spacingMs: 1200, log: false });
const served = new Map(getCameras().map(c => [c.id, c]));
for (const cam of CAMERAS) {
  const c = served.get(cam.id);
  console.log(`${(c ? c.status : 'offline').padEnd(8)} ${cam.kind.padEnd(8)} ${cam.id.padEnd(18)} ${(c?.videoId || cam.youtube.video).padEnd(12)} ${cam.name}`);
}
console.log(`\n${sum.live} live, ${sum.offline} offline, ${sum.unknown} unknown`);
