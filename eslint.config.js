// ESLint 9 flat config（P3-35）
// 配套 .prettierrc：格式交给 Prettier，ESLint 只管代码问题，
// 因此最后叠一层 eslint-config-prettier 关掉所有与格式冲突的规则。
//
// 只 lint src/：scripts/ 下是一次性验证脚本（Node ESM，用到不少浏览器/Node
// 混合全局），纳入会引入大量与产品代码无关的噪声。
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettierConfig from 'eslint-config-prettier';

export default tseslint.config(
  { ignores: ['dist/**', 'public/**', 'node_modules/**', 'scripts/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettierConfig,
  {
    files: ['src/**/*.ts'],
    rules: {
      // DOM 构造里 `as HTMLButtonElement` 这类断言是本项目常态
      // （h() 返回 HTMLElement），改成逐处类型守卫代价远大于收益
      '@typescript-eslint/no-non-null-assertion': 'warn',
      '@typescript-eslint/no-explicit-any': 'warn',
      // 空 catch 是刻意的忽略（清理 MEMFS / localStorage 不可用时），
      // 但必须留注释说明
      'no-empty': ['error', { allowEmptyCatch: false }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  }
);
