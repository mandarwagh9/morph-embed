// ESLint 9 flat config for Morph. Rules kept light so `npm run lint` passes clean
// on the current tree without forcing edits to non-owned modules.

const sharedRules = {
  'no-undef': 'error',
  'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
  'no-console': 'off',
  'no-empty': 'off',
};

// Browser / extension globals (window, document, chrome, MorphDSL, …).
const browserGlobals = {
  window: 'readonly',
  document: 'readonly',
  chrome: 'readonly',
  self: 'readonly',
  location: 'readonly',
  navigator: 'readonly',
  fetch: 'readonly',
  DOMParser: 'readonly',
  Node: 'readonly',
  Element: 'readonly',
  HTMLElement: 'readonly',
  MutationObserver: 'readonly',
  getComputedStyle: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  CustomEvent: 'readonly',
  MorphDSL: 'readonly',
  requestAnimationFrame: 'readonly',
  cancelAnimationFrame: 'readonly',
  KeyboardEvent: 'readonly',
  Event: 'readonly',
  history: 'readonly',
  URL: 'readonly',
  Blob: 'readonly',
  confirm: 'readonly',
  module: 'writable',
  console: 'readonly',
};

// Node globals (process, Buffer, __dirname, require, module, …).
const nodeGlobals = {
  process: 'readonly',
  Buffer: 'readonly',
  __dirname: 'readonly',
  __filename: 'readonly',
  module: 'writable',
  require: 'readonly',
  exports: 'writable',
  console: 'readonly',
  global: 'writable',
  globalThis: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  fetch: 'readonly',
  URL: 'readonly',
  AbortController: 'readonly',
};

export default [
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'sdk/dist/**', // built SDK bundle mirrored for npm pack
      'extension/src/dsl.js', // generated copy of shared/dsl.js
      'extension/icons/**',
    ],
  },
  // Extension + shared DSL: browser-style globals, script sources.
  {
    files: ['extension/**/*.js', 'shared/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: browserGlobals,
    },
    rules: sharedRules,
  },
  // ESM sources: .mjs everywhere + backend/ (package.json "type":"module").
  {
    files: ['**/*.mjs', 'backend/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: nodeGlobals,
    },
    rules: sharedRules,
  },
  // CommonJS Node sources: tests/ (require) + CJS tools (generate-icons.js).
  {
    files: ['tests/**/*.js', 'tools/**/*.cjs', 'tools/generate-icons.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: nodeGlobals,
    },
    rules: sharedRules,
  },
];
