import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import prettier from 'eslint-config-prettier/flat';
import globals from 'globals';

/**
 * One flat config for the whole workspace, scoped by directory.
 *
 * The org standard calls for a shared ESLint preset (`@web3web4/eslint-config`);
 * it is not published to npm yet, so this file *is* the shared config and every
 * package is covered by the root `pnpm lint` script. When the preset exists,
 * `js.configs.recommended` and `tseslint.configs.recommended` below become it.
 */
export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/.next/**',
      '**/out/**',
      '**/.turbo/**',
      '**/node_modules/**',
      // Vendored by `npx skills`; the repo does not own their style.
      '.agents/skills/**',
      'coverage/**',
      'task-plans/**',
      'agents-instructions/**',
      'docs/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  // --- baseline for all source ----------------------------------------------
  {
    files: ['**/*.{ts,tsx,js,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'prefer-const': 'error',
      'no-var': 'error',
      'object-shorthand': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrors: 'none',
        },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'warn',
        {
          prefer: 'type-imports',
          fixStyle: 'separate-type-imports',
          // vi.mock() factories need `importOriginal<typeof import('…')>()`;
          // an inline import() type is the only way to type them.
          disallowTypeAnnotations: false,
        },
      ],
    },
  },

  // --- the library never prints; it emits log records (logger.ts owns the sink)
  {
    files: ['packages/core/src/**/*.ts'],
    rules: { 'no-console': 'error' },
  },
  // logger.ts IS the default sink, so it owns the one console.log; engine.ts
  // uses the type-safe EventEmitter declaration-merging pattern by design.
  {
    files: ['packages/core/src/logger.ts'],
    rules: { 'no-console': 'off' },
  },
  // The three emitters type their events by merging an interface with the class,
  // which is the pattern Node's own typings prescribe.
  {
    files: [
      'packages/core/src/pipeline/engine.ts',
      'packages/core/src/conversation/index.ts',
      'packages/core/src/conversation/session.ts',
    ],
    rules: { '@typescript-eslint/no-unsafe-declaration-merging': 'off' },
  },

  // --- hosts: writing to stdout IS the job ----------------------------------
  {
    files: ['packages/cli/src/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  // --- measurement scripts: stdout is their report -------------------------
  {
    files: ['tools/**/*.mjs'],
    rules: { 'no-console': 'off' },
  },
  // --- web app ---------------------------------------------------------------
  // Only the classic hooks rules ship here. `recommended-latest` additionally
  // turns on the React Compiler rule set (refs, set-state-in-effect, …), which
  // this codebase deliberately does not follow: it targets React 19 with
  // hand-written memoization, and the compiler is not enabled.
  {
    files: [
      'apps/web/src/**/*.{ts,tsx}',
      'apps/site/src/**/*.{ts,tsx}',
      'apps/setup-agent/src/**/*.{ts,tsx}',
    ],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  // Web log forwarding mirrors core records onto the server console,
  // including plain info-level lines.
  {
    files: ['apps/web/src/server/session.ts'],
    rules: { 'no-console': 'off' },
  },

  // --- tests and config files run in plain Node ------------------------------
  {
    files: [
      '**/*.{test,spec}.{ts,tsx}',
      '**/vitest.config.ts',
      '**/next.config.ts',
      'eslint.config.mjs',
    ],
    rules: {
      'no-console': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      // Stubs capture their own instance on purpose (e.g. a fake
      // SpeechSynthesisUtterance recording the last utterance).
      '@typescript-eslint/no-this-alias': 'off',
    },
  },

  // Formatting belongs to Prettier; turn off every stylistic rule that fights it.
  prettier,
);
