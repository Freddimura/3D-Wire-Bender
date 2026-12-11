/* ESLint: correctness rules only. Nothing here is about
   formatting or style. The main job is no-undef: the app/ scripts share state through window.WB* globals
   and script load order (app/index.html), so a misspelt or missing global shows up here before it
   shows up in the running app. Declare a new shared global in APP_GLOBALS below. */
'use strict';
const globals = require('globals');

/* Globals the app/ scripts publish on window and read from each other (see CLAUDE.md, "Module map"). */
const APP_GLOBALS = Object.fromEntries([
  'THREE', 'WB', 'WBAsk', 'WBBusy', 'WBControl', 'WBDraw', 'WBFeed', 'WBFeedAck', 'WBFeedBlock',
  'WBFeedDebug', 'WBFeedGate', 'WBFeedPrb', 'WBFeedStatus', 'WBGrblSim', 'WBHome', 'WBHoming', 'WBHost', 'WBI18N',
  'WBImp', 'WBMach', 'WBMsg', 'WBNotify', 'WBProgram', 'WBRun', 'WBSaveFile', 'WBSetup', 'WBSim',
  'WBSetupBackup', 'WBShapes', 'WBStatus', 'WBStep', 'WBStepOut', 'WBTests', 'WBToast', 'WBTool', 'WBU', 'occtimportjs',
  'WBControlCharts', 'WBControlReference', 'WBDesignCore', 'WBDiag', 'WBExamples', 'WBProgramPhoto', 'WBProgramWorkers',
].map((k) => [k, 'writable']));

const CORRECTNESS = {
  'no-undef': 'error',
  'no-dupe-keys': 'error',
  'no-dupe-args': 'error',
  'no-dupe-class-members': 'error',
  'no-duplicate-case': 'error',
  'no-const-assign': 'error',
  'no-func-assign': 'error',
  'no-class-assign': 'error',
  'no-import-assign': 'error',
  'no-redeclare': 'error',
  'no-self-assign': 'error',
  'no-unreachable': 'error',
  'no-unsafe-finally': 'error',
  'no-unsafe-negation': 'error',
  'no-obj-calls': 'error',
  'no-invalid-regexp': 'error',
  'no-sparse-arrays': 'error',
  'no-compare-neg-zero': 'error',
  'no-setter-return': 'error',
  'getter-return': 'error',
  'constructor-super': 'error',
  'no-this-before-super': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
  'for-direction': 'error',
};

module.exports = [
  {
    ignores: ['node_modules/**', 'dist/**', 'app/vendor/**', 'app/occt-import-js.js'],
  },
  {
    /* The page scripts: classic browser scripts, loaded in order by app/index.html. */
    files: ['app/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: { ...globals.browser, ...APP_GLOBALS, module: 'readonly', require: 'readonly' }, // module/require: Node branch of the UMD footers
    },
    rules: CORRECTNESS,
  },
  {
    files: ['app/planworker.js', 'app/machworker.js'],
    languageOptions: { globals: { ...globals.worker, ...APP_GLOBALS } },
  },
  {
    /* Electron main and preload, the browser version's server, the tests and this config: CommonJS on Node. */
    files: ['desktop/**/*.js', 'web/**/*.js', 'tests/**/*.js', 'eslint.config.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    rules: CORRECTNESS,
  },
];
