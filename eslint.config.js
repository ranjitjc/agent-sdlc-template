// @ts-check
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Add your stack's plugins here once it is chosen (for example React's hooks and jsx-a11y
// rules for apps/web/src/**/*.tsx).
export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      'docs/**',
      '.claude/**',
      'tests/qa/**',
      'e2e/runs/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    // The agent dashboard's page is plain JavaScript that runs as is in the browser.
    files: ['scripts/agent-dashboard/public/**/*.js'],
    languageOptions: { globals: { ...globals.browser } },
  },
);
