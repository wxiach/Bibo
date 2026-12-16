import tseslint from 'typescript-eslint';

const HEX_COLOR_RE = '\\b(?:bg|text|border|outline|ring|fill|stroke)-\\[#';

const NO_PRIVACY_AND_STYLE_VIOLATIONS = [
  {
    selector: "MemberExpression[object.name='chrome'][property.name='history']",
    message: 'Privacy invariant: never read browser history (chrome.history).',
  },
  {
    selector: `JSXAttribute[name.name='className'] Literal[value=/${HEX_COLOR_RE}/]`,
    message: 'UI invariant: avoid hardcoded hex colors; use semantic tokens from globals.css.',
  },
  {
    selector: `JSXAttribute[name.name='className'] TemplateElement[value.raw=/${HEX_COLOR_RE}/]`,
    message: 'UI invariant: avoid hardcoded hex colors; use semantic tokens from globals.css.',
  },
  {
    selector: `CallExpression[callee.name='cva'] Literal[value=/${HEX_COLOR_RE}/]`,
    message: 'UI invariant: avoid hardcoded hex colors in cva; use semantic tokens from globals.css.',
  },
];

const NO_RAW_NETWORK = [
  {
    selector: "CallExpression[callee.name='fetch']",
    message: 'Privacy invariant: route all external requests through src/lib/aiClient.ts.',
  },
  {
    selector: "NewExpression[callee.name=/^(XMLHttpRequest|WebSocket)$/]",
    message: 'Privacy invariant: do not open undeclared external network connections.',
  },
];

const NO_DIRECT_BOOKMARK_WRITES_IN_UI = [
  {
    selector:
      "MemberExpression[object.object.name='chrome'][object.property.name='bookmarks'][property.name=/^(create|update|move|remove|removeTree)$/]",
    message: 'Layer boundary: route bookmark mutations through src/lib/ instead of UI components.',
  },
];

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'public/**'],
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: { jsx: true },
      },
    },
    rules: {
      'no-nested-ternary': 'error',
      'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
      'no-restricted-syntax': ['error', ...NO_PRIVACY_AND_STYLE_VIOLATIONS, ...NO_RAW_NETWORK],
    },
  },
  {
    files: ['src/lib/aiClient.ts', 'src/lib/pageMetaFetch.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...NO_PRIVACY_AND_STYLE_VIOLATIONS],
    },
  },
  {
    files: ['src/lib/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/*'],
              message: 'Use explicit relative .ts imports inside src/lib/ so Node tests can run directly.',
            },
            {
              group: ['react', 'react-dom', '../components/*', '../pages/*'],
              message: 'Core logic in src/lib/ must not depend on React or UI components.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/components/**/*.{ts,tsx}', 'src/pages/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../*'],
              message: 'Use @/ path aliases instead of parent-directory relative imports in UI files.',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        ...NO_PRIVACY_AND_STYLE_VIOLATIONS,
        ...NO_RAW_NETWORK,
        ...NO_DIRECT_BOOKMARK_WRITES_IN_UI,
      ],
    },
  },
  {
    files: ['tests/**/*.ts'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
      },
    },
    rules: {
      'no-nested-ternary': 'error',
    },
  },
);
