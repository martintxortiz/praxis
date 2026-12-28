import { defineConfig, globalIgnores } from "eslint/config";
import solid from "eslint-plugin-solid/configs/v2";
import tseslint from "typescript-eslint";

export default defineConfig([globalIgnores(["dist"]), tseslint.configs.recommended, solid]);
