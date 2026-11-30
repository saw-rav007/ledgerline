import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import security from 'eslint-plugin-security';
import tseslint from 'typescript-eslint';

const moneyMessage = 'Money paths use integer cents: use src/lib/money.ts';

export default defineConfig(
  globalIgnores([
    '**/.next/',
    '**/node_modules/',
    '**/.data/',
    '**/coverage/',
    '**/playwright-report/',
    '**/test-results/',
    '**/next-env.d.ts',
  ]),
  nextVitals,
  { files: ['**/*.{ts,tsx}'], extends: [tseslint.configs.recommended] },
  security.configs.recommended,
  {
    // detect-object-injection flags every `obj[key]` (incl. typed arrays and Maps-by-index);
    // it is noise in typed code. Inputs are validated with zod at the boundaries instead.
    rules: { 'security/detect-object-injection': 'off' },
  },
  {
    files: ['**/*.test.ts', 'tests/**', 'scripts/**'],
    rules: { 'security/detect-non-literal-fs-filename': 'off' },
  },
  {
    files: [
      'src/lib/money/**',
      'src/lib/money.ts',
      'src/lib/ledger/**',
      'src/lib/match/**',
      'src/lib/ingest/**',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.type='Identifier'][callee.name=/^(parseFloat|Number)$/]",
          message: moneyMessage,
        },
        {
          selector:
            "CallExpression[callee.type='MemberExpression'][callee.object.name='Number']:matches([callee.computed=false][callee.property.name='parseFloat'], [callee.computed=true][callee.property.value='parseFloat'])",
          message: moneyMessage,
        },
        {
          selector:
            "CallExpression[callee.type='MemberExpression']:matches([callee.computed=false][callee.property.name='toFixed'], [callee.computed=true][callee.property.value='toFixed'])",
          message: moneyMessage,
        },
      ],
    },
  },
);
