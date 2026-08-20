// @ts-check
import tsPlugin from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import prettierConfig from 'eslint-config-prettier';

export default [
  {
    ignores: ['dist/**', 'node_modules/**', 'tests/fixtures/**'],
  },
  {
    files: ['src/**/*.ts', 'bin/**/*.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        project: './tsconfig.json',
        sourceType: 'module',
      },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
    },
    rules: {
      ...tsPlugin.configs['recommended'].rules,
      ...tsPlugin.configs['recommended-requiring-type-checking'].rules,

      // Enforce the layering rules from the architecture doc:
      // domain code should never reach for raw fs/http directly.
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'node:fs',
              message:
                'Domain code must depend on the FileSystem interface, not node:fs directly. Only src/filesystem/ may import this.',
            },
            {
              name: 'fs',
              message:
                'Domain code must depend on the FileSystem interface, not node:fs directly. Only src/filesystem/ may import this.',
            },
          ],
        },
      ],

      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': ['warn', { allow: ['error'] }], // logging/ should be the only place using console
    },
  },
  // Allow node:fs inside the filesystem module itself.
  {
    files: ['src/filesystem/**/*.ts'],
    rules: {
      'no-restricted-imports': 'off',
    },
  },
  // node:test's top-level `test(name, fn)` returns a Promise that we
  // intentionally don't await — the test runner manages that lifecycle.
  {
    files: ['**/*.test.ts'],
    rules: {
      '@typescript-eslint/no-floating-promises': 'off',
    },
  },
  prettierConfig,
];
