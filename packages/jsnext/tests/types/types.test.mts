import type { ESLint, Linter } from "eslint";
import jsnext from "@eslint/jsnext";

jsnext satisfies ESLint.Plugin;
jsnext.meta.name satisfies string;
jsnext.meta.version satisfies string;

const config: Linter.Config[] = [
	{
		files: ["**/*.ts", "**/*.tsx"],
		plugins: { jsnext },
		language: "jsnext/js",
	},
	{
		files: ["**/*.ts"],
		plugins: { jsnext },
		language: "jsnext/ts",
		languageOptions: {
			sourceType: "module",
			dialect: "ts",
		},
	},
];

void config;
