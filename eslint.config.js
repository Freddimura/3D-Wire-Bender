/* ESLint: correctness and maintainability rules. Nothing here is about formatting (Prettier does that,
   see .prettierrc.json). The first job is still no-undef: the app/ scripts share state through window.WB*
   globals and script load order (app/index.html), so a misspelt or missing global shows up here before it
   shows up in the running app. Declare a new shared global in APP_GLOBALS below.

   The rules are stricter than the code that existed when they were turned on. Those older findings are
   recorded in eslint-suppressions.json (ESLint's bulk suppressions), so lint passes today and fails on
   anything new. Fixing an old finding makes its entry unused: run `npm run lint:prune` to drop it.
   See docs/coding-standards.md, "The lint baseline". */
'use strict';
const js = require('@eslint/js');
const globals = require('globals');

/* Globals the app/ scripts publish on window and read from each other (see CLAUDE.md, "Module map"). */
const APP_GLOBALS = Object.fromEntries(
  [
    'THREE',
    'WB',
    'WBAsk',
    'WBBringup',
    'WBBringupUI',
    'WBBusy',
    'WBControl',
    'WBDraw',
    'WBFeed',
    'WBFeedAck',
    'WBFeedBlock',
    'WBFeedDebug',
    'WBFeedGate',
    'WBFeedPrb',
    'WBFeedStatus',
    'WBGrblSim',
    'WBHome',
    'WBHoming',
    'WBGrblSender',
    'WBFeedCore',
    'WBDesignFix',
    'WBDesignSketches',
    'WBDesignExplain',
    'WBDesignLibrary',
    'WBNextStep',
    'WBViewSharpness',
    'WBUpdateCore',
    'WBUpdates',
    'WBProgramInsights',
    'WBProgramCalibration',
    'WBProgramTestPiece',
    'WBProgramMeasure',
    'WBSetupSheet',
    'WBPreflight',
    'WBRunLog',
    'WBQueue',
    'WBRunScreen',
    'WBMachineSettings',
    'WBHost',
    'WBI18N',
    'WBSafetyDE',
    'WBTextDE',
    'WBTextTable',
    'WBTextDEPage',
    'WBTextDEDesign',
    'WBTextDESetup',
    'WBTextDEControl',
    'WBTextDEProgram',
    'WBImp',
    'WBMach',
    'WBMsg',
    'WBNotify',
    'WBOperator',
    'WBProgram',
    'WBRun',
    'WBSaveFile',
    'WBSetup',
    'WBSim',
    'WBSimVector',
    'WBSimTravel',
    'WBSimNest',
    'WBSimAccuracy',
    'WBSimDistance',
    'WBSimBeside',
    'WBSimKinematics',
    'WBSimPart',
    'WBSimNotes',
    'WBSimPlan',
    'WBSimModel',
    'WBSimShapes',
    'WBSimPose',
    'WBSimNotice',
    'WBSimClear',
    'WBSimWire',
    'WBSimTrack',
    'WBSimMoves',
    'WBSimResult',
    'WBSimInsight',
    'WBSimResume',
    'WBSimScore',
    'WBSetupBackup',
    'WBShapes',
    'WBStatus',
    'WBStep',
    'WBStepOut',
    'WBTests',
    'WBToast',
    'WBTool',
    'WBU',
    'occtimportjs',
    'WBControlCharts',
    'WBControlReference',
    'WBDesignCore',
    'WBDiag',
    'WBExamples',
    'WBProgramPhoto',
    'WBProgramWorkers',
  ].map((k) => [k, 'writable']),
);

/* Mistakes: code that does not do what it says. Applies everywhere, tests included. */
const CORRECTNESS = {
  ...js.configs.recommended.rules,
  /* `const { id, ...rest } = part` leaves a name out on purpose */
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
  /* an empty block needs a comment that says why nothing happens there (a catch most of all) */
  'no-empty': 'error',
  eqeqeq: ['error', 'always', { null: 'ignore' }],
  'no-var': 'error',
  'prefer-const': ['error', { destructuring: 'all' }],
  'no-shadow': 'error',
  /* a let or const read before its line in the same scope throws when it runs */
  'no-use-before-define': ['error', { functions: false, classes: false, variables: false }],
  'no-loop-func': 'error',
  'no-eval': 'error',
  'no-implied-eval': 'error',
  'no-new-func': 'error',
  'no-alert': 'error',
  radix: 'error',
};

/* Size and shape of first-party code (not the tests): limits that keep a function readable and testable.
   The numbers are ceilings for new code, not targets. */
const SHAPE = {
  complexity: ['error', 20],
  'max-depth': ['error', 5],
  'max-params': ['error', 6],
  'max-nested-callbacks': ['error', 5],
  'max-lines-per-function': ['error', { max: 150, skipBlankLines: true, skipComments: true }],
  'max-lines': ['error', { max: 1500, skipBlankLines: true, skipComments: true }],
  /* every script runs in strict mode: 'use strict' at the top of the file's wrapper function */
  strict: ['error', 'safe'],
};

module.exports = [
  {
    ignores: ['node_modules/**', 'dist/**', 'app/vendor/**', 'app/occt-import-js.js'],
  },
  {
    /* a stale `eslint-disable` comment is an error, so they do not pile up */
    linterOptions: { reportUnusedDisableDirectives: 'error' },
  },
  {
    /* The page scripts: classic browser scripts, loaded in order by app/index.html. */
    files: ['app/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: { ...globals.browser, ...APP_GLOBALS, module: 'readonly', require: 'readonly' }, // module/require: Node branch of the UMD footers
    },
    rules: { ...CORRECTNESS, ...SHAPE },
  },
  {
    files: ['app/planworker.js', 'app/machworker.js'],
    languageOptions: { globals: { ...globals.worker, ...APP_GLOBALS } },
    /* a worker script has no wrapper function, so its 'use strict' stands at the top of the file */
    rules: { strict: ['error', 'global'] },
  },
  {
    /* these two publish one function that takes a destructured argument, where a function-level
       'use strict' is a syntax error: theirs stands at the top of the file too */
    files: ['app/control-charts.js', 'app/program-workers.js'],
    rules: { strict: ['error', 'global'] },
  },
  {
    /* Electron main and preload, the browser version's server, the tools, the tests and this config: CommonJS on Node. */
    files: ['desktop/**/*.js', 'web/**/*.js', 'tools/**/*.js', 'tests/**/*.js', 'eslint.config.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    rules: CORRECTNESS,
  },
  {
    files: ['desktop/**/*.js', 'web/**/*.js', 'tools/**/*.js'],
    rules: SHAPE,
  },
  {
    /* Playwright runs evaluate() callbacks in the page or the Electron main process. Passing `{ width }` in
       and naming it `width` again inside is the clear way to write that, not a shadowing mistake. */
    files: ['tests/electron/**/*.js', 'tests/web/**/*.js'],
    rules: { 'no-shadow': 'off' },
  },
];
