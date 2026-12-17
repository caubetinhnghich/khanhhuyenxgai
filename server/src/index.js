const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const { createApp } = require('./app');
const { loadConfig } = require('./config');

try {
  const config = loadConfig();
  const app = createApp({ config });
  app.listen(config.port, () => {
    console.log(`Ngân hàng đề đang chạy tại http://localhost:${config.port}`);
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
