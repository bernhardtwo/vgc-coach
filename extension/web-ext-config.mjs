export default {
  ignoreFiles: ['test', 'node_modules', 'package.json', 'package-lock.json', 'web-ext-config.mjs', 'web-ext-artifacts', 'scripts'],
  run: {
    firefox: '/Applications/Zen.app/Contents/MacOS/zen',
    startUrl: ['https://play.pokemonshowdown.com/'],
  },
};
