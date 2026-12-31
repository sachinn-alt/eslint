import type {
	File,
	Language,
	LanguageContext,
	LanguageOptions,
	OkParseResult,
	ParseResult,
	Plugin,
} from "@eslint/core";
import type { AST, SourceCode } from "eslint";

interface JSNextLanguageOptions extends LanguageOptions {
	sourceType?: "script" | "module" | "commonjs" | undefined;
	dialect?: "js" | "ts" | undefined;
	jsx?: boolean | undefined;
	declaration?: boolean | undefined;
	lib?: string[] | undefined;
	ecmaVersion?: number | "latest" | undefined;
	globals?:
		| Record<
				string,
				| boolean
				| "readonly"
				| "writable"
				| "readable"
				| "writeable"
				| "off"
				| null
		  >
		| undefined;
	parserOptions?: Record<string, unknown> | undefined;
}

declare class JSNextSourceCode extends SourceCode {
	readonly scopes: unknown;
	readonly flow: unknown;
	isCapturedReference(node: unknown): boolean;
	getBindingOrigins(node: unknown): number;
	isSecondIterationReachable(node: unknown): boolean;
}

declare class JSNextLanguage implements Language<{
	LangOptions: JSNextLanguageOptions;
	Code: JSNextSourceCode;
	RootNode: AST.Program;
	Node: AST.Program;
}> {
	fileType: "text";
	lineStart: 1;
	columnStart: 0;
	nodeTypeKey: "type";
	visitorKeys: Record<string, string[]>;
	defaultLanguageOptions: JSNextLanguageOptions;
	constructor(options?: {
		dialect?: "js" | "ts" | undefined;
		jsx?: boolean | undefined;
	});
	validateLanguageOptions(languageOptions: JSNextLanguageOptions): void;
	normalizeLanguageOptions(
		languageOptions: JSNextLanguageOptions,
	): JSNextLanguageOptions;
	matchesSelectorClass(
		className: string,
		node: AST.Program,
		ancestry: AST.Program[],
	): boolean;
	parse(
		file: File,
		context: LanguageContext<JSNextLanguageOptions>,
	): ParseResult<AST.Program>;
	createSourceCode(
		file: File,
		parseResult: OkParseResult<AST.Program>,
	): JSNextSourceCode;
}

declare const jsnext: Plugin & {
	readonly meta: {
		readonly name: string;
		readonly version: string;
	};
	readonly languages: {
		readonly js: JSNextLanguage;
		readonly jsx: JSNextLanguage;
		readonly ts: JSNextLanguage;
		readonly tsx: JSNextLanguage;
	};
	readonly JSNextLanguage: typeof JSNextLanguage;
	readonly JSNextSourceCode: typeof JSNextSourceCode;
};

export = jsnext;
