import { checkOfficialTnHolidays } from './services/tnHolidayScraper.js';

async function main() {
  console.log('[Cron] Starting scheduled Tamil Nadu Government holiday check...');
  const result = await checkOfficialTnHolidays();
  console.log('[Cron] Check finished:', JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error('[Cron] Failed:', err);
  process.exitCode = 1;
});
