// ESLint (flat config) — regras recomendadas, sem formatação opinativa.
// Objetivo: pegar erro real (variável não usada, hook errado), não brigar com estilo.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '.agent/**',
      '.agents/**',
      '_bmad/**',
      '_bmad-output/**',
      'conversa/**',
      'analise-replica/**',
      'artefatos/**'
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['packages/**/*.ts', 'packages/**/*.tsx'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser }
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // O código usa `any` nas bordas do Prisma/Fastify de forma consciente;
      // tipar tudo é trabalho incremental, não erro de lint.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
      ],
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Regras novas e opinativas do plugin de hooks: aviso para revisão
      // incremental, não erro que trave o trabalho (padrão atual do app é
      // sincronizar formulário a partir dos dados carregados).
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/refs': 'warn'
    }
  },
  {
    // Service worker do PWA: globais de worker, não de janela.
    files: ['packages/web/public/**/*.js'],
    languageOptions: { globals: { ...globals.serviceworker } }
  }
);
