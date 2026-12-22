// Sandbox entrypoint (program/v1, Node 22, stdlib only): copy the signed
// PREDICTED.json bind receipt to /output. Live trading runs outside the
// sandbox via bot.mjs; this program reads no secrets and uses no network.
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const botDir = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
mkdirSync(outputDir, { recursive: true });
copyFileSync(join(botDir, 'PREDICTED.json'), join(outputDir, 'PREDICTED.json'));
console.log('PREDICTED.json copied to output');
