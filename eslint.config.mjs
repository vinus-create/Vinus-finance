import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "scripts/generate-icons.*",   // one-off tools, run once in 2026
  ]),
  {
    rules: {
      // Every hit is "load or reset when a sheet opens": one extra render on a tap, no wrong data.
      "react-hooks/set-state-in-effect": "off",
      // const { name: _n, ...rest } = row is how a key is left out
      "@typescript-eslint/no-unused-vars": ["warn", { varsIgnorePattern: "^_", argsIgnorePattern: "^_", ignoreRestSiblings: true }],
    },
  },
]);

export default eslintConfig;
