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
  ]),
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "off",

      // Apostrophes/quotes inside JSX text are intentional prose, not markup.
      "react/no-unescaped-entities": "off",

      // The React Compiler lint rules below flag established data-fetching
      // patterns (setState inside an effect after an async call, reading
      // Date.now() in event handlers) that are functionally correct but not
      // yet compiler-memoizable. Keep them visible as warnings so they can be
      // paid down incrementally without blocking CI on false positives.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
    },
  },
]);

export default eslintConfig;
