const path = require('node:path')
const app = require('../tailwind.config.cjs')

module.exports = {
  ...app,
  content: [path.join(__dirname, '../src/extension/**/*.{js,jsx}'), path.join(__dirname, 'popup.html')],
}
