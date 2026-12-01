import { fileURLToPath } from 'node:url';

// Jest sets NODE_ENV=test, and the `config` package warns ("NODE_ENV value of
// 'test' did not match any deployment config file names") once per test file
// when no config file is named for it. The tests get their own config folder
// with an empty test.json: the warning goes away, and the tests no longer read
// a developer's git-ignored config/ (CI has none), so local runs match CI.
// Set here, before Jest starts its workers, which inherit the environment.
process.env.NODE_CONFIG_DIR ||= fileURLToPath(
  new URL('./tests/config', import.meta.url)
);

export default {
  testEnvironment: "node",
  moduleNameMapper: {
    '^@evershop/postgres-query-builder$': '<rootDir>/packages/postgres-query-builder/dist/index.js',
    '^@evershop/postgres-query-builder/(.*)$': '<rootDir>/packages/postgres-query-builder/dist/$1',
    '^@components/(.*)\\.jsx$': '<rootDir>/packages/evershop/dist/components/$1.js',
    '^@components/(.*)$': '<rootDir>/packages/evershop/dist/components/$1',
    '\\.(css|scss)$': '<rootDir>/tests/styleStub.cjs',
    '^(\\.{1,2}/.*)\\.jsx?$': '$1'
  },
  transformIgnorePatterns: [
    "/node_modules/(?!(@evershop)/)"
  ],
  testMatch: ["**/dist/**/tests/**/unit/**/*.test.[jt]s"],
  modulePathIgnorePatterns: ["<rootDir>/packages/evershop/src/"]
};
