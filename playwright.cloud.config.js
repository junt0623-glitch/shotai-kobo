// Claude Code（クラウド）などで、インストール済みのChromeを使ってテストするための設定
// 使い方: npx playwright test -c playwright.cloud.config.js
const base = require('./playwright.config.js');
module.exports = {
  ...base,
  reporter: 'list',
  projects: [{ name: 'chrome', use: { launchOptions: { executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome' }, viewport: { width: 1300, height: 900 } } }]
};
