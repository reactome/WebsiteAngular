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
  await fs.copy(
    './projects/reactome-table/src/assets/fonts/RobotoMono.ttf',
    'web-component-demo/media/RobotoMono.ttf' // where the stylesheet's url() points
  );
  console.log('Files concatenated successfully!');
};

build();
