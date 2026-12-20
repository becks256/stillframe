import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const unusedVars = [
  "error",
  {
    varsIgnorePattern: "^_",
    args: "all",
    argsIgnorePattern: "^_",
    caughtErrors: "all",
    caughtErrorsIgnorePattern: "^_",
    destructuredArrayIgnorePattern: "^_",
  },
];

export default defineConfig(
  globalIgnores(["dist/", "data/", "coverage/"]),
  js.configs.recommended,
  {
    files: ["**/*.{js,mjs,cjs}"],
    rules: { "no-unused-vars": unusedVars },
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [tseslint.configs.recommended],
    rules: { "@typescript-eslint/no-unused-vars": unusedVars },
  },
  {
    files: ["*.config.{js,ts}", "{server,scripts,tests}/**/*.{js,mjs,ts}"],
    languageOptions: { globals: globals.nodeBuiltin },
  },
  {
    files: ["web/src/**/*.{js,ts,tsx}"],
    languageOptions: { globals: globals.browser },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  {
    files: ["web/public/sw.js"],
    languageOptions: { globals: globals.serviceworker, sourceType: "script" },
  },
  {
    // Filenames and Wi-Fi names deliberately filter ASCII control characters.
    files: ["server/media.ts", "shared/schema.ts"],
    rules: { "no-control-regex": "off" },
  },
);
