const fs = require('fs-extra');
const concat = require('concat');

const build = async () => {
  // The build names no polyfills, so it writes no polyfills.js.
  const files = ['./dist/reactome-table-wc/browser/main.js'];

  await fs.ensureDir('web-component-demo');
  await concat(files, 'web-component-demo/reactome-table-wc.js');
  await fs.copy(
    './dist/reactome-table-wc/browser/styles.css',
    'web-component-demo/reactome-table-styles.css'
  );
  // The font, under the name and in the folder the builder gave it, which is
  // what the stylesheet's url() points at.
  await fs.copy('./dist/reactome-table-wc/browser/media', 'web-component-demo/media');
  console.log('Files concatenated successfully!');
};

build();
